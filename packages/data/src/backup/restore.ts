import { ShopError } from '../context'
import type { Device } from '../device'
import type { SqlDriver, SqlValue } from '../driver'
import { currentVersion, migrate, type Migration } from '../migrate'
import { LOCAL_TABLES, MIGRATIONS } from '../schema'
import { checkTotals, rebuildTotals } from '../totals'
import { FRAME_END, Reader, SENTENCES, checkedEnd, isName, keyMatches, openFrame, readHeader, unpackRows, type BackupHeader } from './format'
import { deriveBackupKey, saveBackupKey, type KeyProgress } from './key'
import { writeBackupLog } from './log'
import type { ByteSource } from './streams'
import type { RowProgress } from './write'

/*
 * Restoring a backup: "the old phone is gone, here is the new one".
 *
 * The target is a database with no shop in it. Best is a brand-new file with
 * nothing in it at all. One that openDatabase has already been through is
 * taken as well: it then holds nothing but the device row that ensureDevice
 * made for the new install, and as long as no record was written under it,
 * that row is removed, because the restored phone takes the identity of the
 * phone the backup came from (device id, name and bill letter), and so
 * carries on its bill numbers. Anything more in a shop table and the restore
 * is refused: a restore never mixes two shops and never writes over one.
 *
 * Order of work:
 *  1. Read the header. Refuse a file that is not a backup, that is damaged,
 *     or that was made by a newer app (file format or schema).
 *  2. Make the key from the password and the salt in the header, and compare
 *     it with the header's key check: a wrong password is refused here,
 *     before the target is touched.
 *  3. In ONE transaction on the target:
 *     - bring a blank database to the schema version of the backup (a
 *       database that is already past that version is refused);
 *     - check that it is empty;
 *     - read the frames in order and add their rows, many rows to a
 *       statement. Foreign keys are checked at the end of the transaction
 *       (PRAGMA defer_foreign_keys), because tables point at each other and
 *       at themselves;
 *     - compare the rows now in each table with the header and the end frame;
 *     - migrate to the newest schema, if the backup was older;
 *     - make the running totals again from the rows (the ledger triggers kept
 *       them while the rows went in; they are rebuilt all the same) and check
 *       them against the rows;
 *     - write the device id into local_meta, keep the backup key so the daily
 *       backup goes on without asking, and add "restored" to the history.
 *  4. The transaction is saved only if every step passed. On any failure it
 *     is rolled back and the target is exactly as it was given: there is
 *     never a half-filled shop, and the caller need not delete the file.
 *
 * Afterwards call openDatabase on the target as at every start: ensureDevice
 * finds the restored identity.
 */

export interface RestoreOptions {
  onKeyProgress?: KeyProgress
  onProgress?: RowProgress
  now?: () => Date
  /** Every schema version this app knows. Tests pass their own. */
  migrations?: readonly Migration[]
  /** The most `?` in one statement. Old SQLite on Android allows 999. */
  maxVariables?: number
  /** For the history line. */
  fileName?: string | null
  userName?: string | null
}

export interface RestoreReport {
  header: BackupHeader
  /** The identity this phone now has: that of the phone the backup came from. */
  device: Device
  rows: number
  counts: Record<string, number>
  frames: number
  /** Bytes read from the file. */
  bytes: number
  /** Schema version of the backup, and of the database now. */
  schema: { from: number; to: number }
  /** The unused device row of the new install was taken out to make room for the restored one. */
  replacedUnusedDevice: boolean
}

export const RESTORE_SENTENCES = {
  wrongPassword: 'That is not the password this backup was made with.',
  newerSchema: 'This backup was made by a newer version of the app. Update the app on this phone first, then restore.',
  olderIntoNewer: 'This backup is from an older version of the app. Restore it on a newly installed app, before anything else is set up.',
  notEmpty: 'This phone already has shop records. A backup can only be restored onto a new, empty app.',
  totals: 'The backup was read, but its stock or balances do not add up. Nothing was changed on this phone.',
  failed: 'The backup could not be restored. Nothing was changed on this phone.',
} as const

/** What a backup file says about itself. Needs no password. */
export async function readBackupHeader(source: ByteSource): Promise<BackupHeader> {
  return (await readHeader(new Reader(source))).header
}

export async function restoreBackup(target: SqlDriver, source: ByteSource, password: string, options: RestoreOptions = {}): Promise<RestoreReport> {
  const now = options.now ?? (() => new Date())
  const migrations = [...(options.migrations ?? MIGRATIONS)].sort((a, b) => a.version - b.version)
  const newest = migrations.length
  const maxVariables = Math.max(1, Math.floor(options.maxVariables ?? 900))

  const reader = new Reader(source)
  const { header, binding } = await readHeader(reader)
  if (header.schemaVersion > newest) throw new ShopError(RESTORE_SENTENCES.newerSchema)

  const key = await deriveBackupKey(typeof password === 'string' ? password : '', header.kdf, options.onKeyProgress)
  if (!keyMatches(key, header.keyCheck)) throw new ShopError(RESTORE_SENTENCES.wrongPassword)

  await target.exec('PRAGMA foreign_keys = ON')
  try {
    return await target.transaction(async (tx) => {
      const before = await currentVersion(tx)
      if (before > header.schemaVersion) throw new ShopError(RESTORE_SENTENCES.olderIntoNewer)
      await migrate(tx, migrations.slice(0, header.schemaVersion), now)

      const replacedUnusedDevice = await makeSureEmpty(tx, header)
      await tx.exec('PRAGMA defer_foreign_keys = ON')

      const allowed = new Set(header.tables)
      const added: Record<string, number> = Object.fromEntries(header.tables.map((t) => [t, 0]))
      const statements = new Map<string, string>()
      let frames = 0
      let rows = 0
      let end
      for (;;) {
        const frame = await openFrame(reader, key, binding, frames)
        frames += 1
        if (frame.kind === FRAME_END) {
          end = checkedEnd(frame.content)
          break
        }
        const page = unpackRows(frame.content)
        if (!allowed.has(page.table)) throw new ShopError(SENTENCES.damaged)
        await insertPage(tx, page.table, page.columns, page.rows, maxVariables, statements)
        added[page.table] += page.rows.length
        rows += page.rows.length
        options.onProgress?.({ table: page.table, rowsDone: rows, rowsTotal: header.totalRows })
      }
      // Nothing may follow the end frame.
      if ((await reader.some(1)).length !== 0) throw new ShopError(SENTENCES.damaged)

      if (end.frames !== frames - 1 || end.rows !== rows || rows !== header.totalRows) throw new ShopError(SENTENCES.damaged)
      for (const table of header.tables) {
        const there = (await tx.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`))?.n ?? 0
        if (there !== header.counts[table] || there !== added[table] || there !== (end.counts[table] ?? 0)) throw new ShopError(SENTENCES.damaged)
      }
      const device = await tx.get<{ id: string; name: string; bill_letter: string }>('SELECT id, name, bill_letter FROM devices WHERE id = ?', [header.device.id])
      if (!device) throw new ShopError(SENTENCES.damaged)

      const after = (await migrate(tx, migrations, now)).to

      await rebuildTotals(tx)
      if ((await checkTotals(tx)).length > 0) throw new ShopError(RESTORE_SENTENCES.totals)

      await tx.run("INSERT OR REPLACE INTO local_meta (key, value) VALUES ('device_id', ?)", [device.id])
      await saveBackupKey(tx, { key, kdf: header.kdf })
      await writeBackupLog(tx, now(), { action: 'restored', fileName: options.fileName ?? null, bytes: reader.bytesRead, userName: options.userName ?? null })

      return {
        header,
        device: { id: device.id, name: device.name, billLetter: device.bill_letter },
        rows,
        counts: added,
        frames,
        bytes: reader.bytesRead,
        schema: { from: header.schemaVersion, to: after },
        replacedUnusedDevice,
      }
    })
  } catch (error) {
    if (error instanceof ShopError) throw error
    // A broken link between rows (found when the transaction is saved), a column this schema does not have, a full disk…
    const failed = new ShopError(RESTORE_SENTENCES.failed)
    ;(failed as Error & { cause?: unknown }).cause = error
    throw failed
  }
}

/**
 * Refuses a target that has a shop in it. The one thing allowed is the
 * device row a new install makes for itself, with nothing written under it;
 * it is removed (returns true) so the restored phone's row can take its
 * place and its bill letter.
 */
async function makeSureEmpty(tx: SqlDriver, header: BackupHeader): Promise<boolean> {
  const local = new Set<string>(LOCAL_TABLES)
  const existing = (await tx.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")).map((r) => r.name).filter((name) => !local.has(name))
  const known = new Set(existing)
  if (!header.tables.every((table) => known.has(table))) throw new ShopError(SENTENCES.damaged)

  for (const table of existing) {
    if (table === 'devices' || !isName(table)) continue
    if (await tx.get(`SELECT 1 AS x FROM ${table} LIMIT 1`)) throw new ShopError(RESTORE_SENTENCES.notEmpty)
  }
  if (!known.has('devices')) return false
  const devices = await tx.all<{ id: string; device_id: string }>('SELECT id, device_id FROM devices LIMIT 2')
  if (devices.length === 0) return false
  const own = await tx.get<{ value: string }>("SELECT value FROM local_meta WHERE key = 'device_id'")
  if (devices.length > 1 || !own || devices[0].id !== own.value || devices[0].device_id !== own.value) throw new ShopError(RESTORE_SENTENCES.notEmpty)
  await tx.run('DELETE FROM devices WHERE id = ?', [own.value])
  return true
}

async function insertPage(tx: SqlDriver, table: string, columns: readonly string[], rows: readonly SqlValue[][], maxVariables: number, statements: Map<string, string>): Promise<void> {
  if (rows.length === 0) return
  const perStatement = Math.max(1, Math.floor(maxVariables / columns.length))
  for (let at = 0; at < rows.length; at += perStatement) {
    const size = Math.min(perStatement, rows.length - at)
    const name = `${table}|${columns.join(',')}|${size}`
    let sql = statements.get(name)
    if (!sql) {
      const one = `(${columns.map(() => '?').join(', ')})`
      sql = `INSERT INTO ${table} (${columns.join(', ')}) VALUES ${Array.from({ length: size }, () => one).join(', ')}`
      statements.set(name, sql)
    }
    const values: SqlValue[] = []
    for (let r = at; r < at + size; r += 1) {
      const row = rows[r]
      for (let c = 0; c < row.length; c += 1) values.push(row[c])
    }
    await tx.run(sql, values)
  }
}
