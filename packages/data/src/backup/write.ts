import { randomBytes } from '@noble/ciphers/webcrypto'
import { bytesToHex } from '@noble/hashes/utils'
import { ShopError, type Ctx } from '../context'
import { SHOP_TABLES } from '../schema'
import { BACKUP_FORMAT, FRAME_END, FRAME_ROWS, encodeHeader, isName, keyCheckOf, packRows, sealFrame, type BackupEnd, type BackupHeader } from './format'
import { newBackupKey, storedBackupKey, type BackupKey, type KeyOptions } from './key'
import type { ByteSink } from './streams'

/*
 * Making a backup.
 *
 * The backup is an export of the rows, read through SqlDriver, so the same
 * code makes it on the phone, in the tests and later on a desktop or a
 * server. It holds every shop table (SHOP_TABLES). Of the tables that belong
 * to the phone it holds nothing but the phone's identity, which is in the
 * header: running totals are rebuilt at a restore, and the print queue, the
 * backup history and the backup key stay behind.
 *
 * Tables are read a page at a time, in id order (`WHERE id > last ORDER BY
 * id LIMIT n`, which walks the primary key), and each page is packed, sealed
 * and handed to the sink before the next is read. Memory use is one page,
 * however large the shop.
 *
 * The whole export runs in one transaction, so the file is the shop at one
 * moment (no bill without its lines) and the counts in the header are exact.
 * Other work on the database waits until it ends.
 *
 * The caller names the file (backupFileName), writes it to a temporary name
 * and renames it when this returns, and adds the line to the backup history
 * (logBackup). If this throws, the caller removes the unfinished file.
 */

export const DEFAULT_PAGE_ROWS = 1000
/** Deflate level. Measured on 220,000 rows: level 3 makes a file 2% larger than level 6 and the backup 15% quicker. */
const DEFAULT_LEVEL = 3

/** Called after each page: how far the rows have got. */
export type RowProgress = (progress: { table: string; rowsDone: number; rowsTotal: number }) => void

/** 'stored': the key kept on this phone (the daily backup). A password: a new key from it. Or a key already made. */
export type BackupKeySource = 'stored' | { password: string } | BackupKey

export interface WriteBackupOptions extends KeyOptions {
  /** Rows in a page (and in a frame of the file). */
  pageRows?: number
  /** Deflate level, 0 to 9. */
  level?: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9
  onProgress?: RowProgress
}

export interface BackupSummary {
  header: BackupHeader
  /** Size of the file. */
  bytes: number
  rows: number
  frames: number
  counts: Record<string, number>
}

export const NO_BACKUP_PASSWORD = 'Set the backup password first. A backup cannot be made without it.'

async function keyFrom(ctx: Ctx, source: BackupKeySource, options: KeyOptions): Promise<BackupKey> {
  if (source === 'stored') {
    const stored = await storedBackupKey(ctx.db)
    if (!stored) throw new ShopError(NO_BACKUP_PASSWORD)
    return stored
  }
  if ('password' in source) return newBackupKey(source.password, options)
  return source
}

export async function writeBackup(ctx: Ctx, keySource: BackupKeySource, sink: ByteSink, options: WriteBackupOptions = {}): Promise<BackupSummary> {
  const { key, kdf } = await keyFrom(ctx, keySource, options)
  const pageRows = Math.max(1, Math.floor(options.pageRows ?? DEFAULT_PAGE_ROWS))
  const level = options.level ?? DEFAULT_LEVEL
  const tables = SHOP_TABLES.filter(isName)

  return ctx.db.transaction(async (tx) => {
    const schema = await tx.get<{ v: number | null }>('SELECT MAX(version) AS v FROM schema_migrations')
    const device = (await tx.get<{ id: string; name: string; bill_letter: string }>('SELECT id, name, bill_letter FROM devices WHERE id = ?', [ctx.device.id])) ?? {
      id: ctx.device.id, name: ctx.device.name, bill_letter: ctx.device.billLetter,
    }
    const counts: Record<string, number> = {}
    let totalRows = 0
    for (const table of tables) {
      counts[table] = (await tx.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`))?.n ?? 0
      totalRows += counts[table]
    }

    const header: BackupHeader = {
      app: 'shop-backup',
      format: BACKUP_FORMAT,
      fileId: bytesToHex(randomBytes(16)),
      schemaVersion: schema?.v ?? 0,
      createdAt: ctx.now().toISOString(),
      device: { id: device.id, name: device.name, billLetter: device.bill_letter },
      shopName: await shopName(tx),
      kdf,
      keyCheck: keyCheckOf(key),
      cipher: 'xchacha20-poly1305',
      compression: 'deflate',
      pageRows,
      tables: [...tables],
      counts,
      totalRows,
    }
    const { bytes: headerBytes, binding } = encodeHeader(header)
    let bytes = headerBytes.length
    await sink.write(headerBytes)

    let frames = 0
    let rowsDone = 0
    const written: Record<string, number> = {}
    for (const table of tables) {
      written[table] = 0
      let last: string | null = null
      for (;;) {
        const rows: Array<Record<string, unknown>> =
          last === null
            ? await tx.all(`SELECT * FROM ${table} ORDER BY id LIMIT ?`, [pageRows])
            : await tx.all(`SELECT * FROM ${table} WHERE id > ? ORDER BY id LIMIT ?`, [last, pageRows])
        if (rows.length === 0) break
        const frame = sealFrame(key, binding, FRAME_ROWS, frames, packRows(table, rows), level)
        await sink.write(frame)
        bytes += frame.length
        frames += 1
        written[table] += rows.length
        rowsDone += rows.length
        options.onProgress?.({ table, rowsDone, rowsTotal: totalRows })
        if (rows.length < pageRows) break
        last = String(rows[rows.length - 1].id)
      }
      if (written[table] !== counts[table]) throw new ShopError('The backup could not be made: the records changed while they were being read. Try again.')
    }

    const end: BackupEnd = { frames, rows: rowsDone, counts: written }
    const endFrame = sealFrame(key, binding, FRAME_END, frames, end, level)
    await sink.write(endFrame)
    bytes += endFrame.length
    return { header, bytes, rows: rowsDone, frames: frames + 1, counts: written }
  })
}

async function shopName(db: Ctx['db']): Promise<string | null> {
  const row = await db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'storeName' AND deleted_at IS NULL")
  if (!row) return null
  try {
    const name: unknown = JSON.parse(row.value)
    return typeof name === 'string' && name.trim() ? name.trim() : null
  } catch {
    return null
  }
}
