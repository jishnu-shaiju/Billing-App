import { randomBytes } from '@noble/ciphers/webcrypto'
import { scryptAsync } from '@noble/hashes/scrypt'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils'
import { ShopError, type Ctx } from '../context'
import type { SqlDriver } from '../driver'
import { kdfIsSane, keyCheckOf, keyMatches, type KdfParams } from './format'

/*
 * The backup password and the key made from it.
 *
 * The owner types the backup password once, at set-up. The key is made from
 * it with scrypt (@noble/hashes). So that the daily backup can run without
 * asking, the key and its salt are kept in `local_meta` on this phone. The
 * password itself is kept nowhere. `local_meta` never goes into a backup, so
 * a backup file holds the salt but neither key nor password, and can only be
 * opened by someone who knows the password.
 *
 * Whoever can read this phone's database can read the shop's records anyway,
 * so keeping the key beside them gives nothing away about this phone; it
 * does let that person open this shop's backup files found elsewhere.
 *
 * Cost: N = 2^16, r = 8, p = 1 (64 MB of memory). Measured in Node 18 on a
 * laptop (i5-1135G7): about 0.28 s with @noble's JavaScript scrypt. A
 * mid-range phone is several times slower, so expect one to three seconds
 * there. It is paid when the password is set, when it is checked and once at
 * a restore; never by the daily backup. The cost is written in each file's
 * header, so it can be raised later without breaking old files.
 *
 * Changing the password makes a new salt and key. Older files still open
 * with the password they were made with.
 */

export const BACKUP_KDF_COST = { N: 2 ** 16, r: 8, p: 1 } as const
export const MIN_BACKUP_PASSWORD = 8
export const MAX_BACKUP_PASSWORD = 200
const SALT_BYTES = 16
const KEY_BYTES = 32

const META_KDF = 'backup_kdf'
const META_KEY = 'backup_key'

export interface BackupKey {
  key: Uint8Array
  kdf: KdfParams
}

/** From 0 to 1 while the key is being made. */
export type KeyProgress = (fraction: number) => void

export interface KeyOptions {
  onKeyProgress?: KeyProgress
  /** A lighter cost, for tests only. */
  cost?: { N: number; r: number; p: number }
}

/** What is wrong with a new backup password, or null. */
export function backupPasswordError(password: unknown): string | null {
  if (typeof password !== 'string' || password.length < MIN_BACKUP_PASSWORD) return `The backup password must have at least ${MIN_BACKUP_PASSWORD} characters.`
  if (password.length > MAX_BACKUP_PASSWORD) return 'The backup password is too long.'
  return null
}

/** The key for a password and the cost and salt given (slow on purpose). */
export async function deriveBackupKey(password: string, kdf: KdfParams, onKeyProgress?: KeyProgress): Promise<Uint8Array> {
  if (!kdfIsSane(kdf)) throw new Error('Bad key settings.')
  let told = -1
  const key = await scryptAsync(password.normalize('NFC'), hexToBytes(kdf.salt), {
    N: kdf.N,
    r: kdf.r,
    p: kdf.p,
    dkLen: KEY_BYTES,
    maxmem: 128 * kdf.N * kdf.r * kdf.p + 64 * 1024 * 1024,
    // Lets the screen draw while the key is made.
    asyncTick: 20,
    onProgress: onKeyProgress
      ? (fraction) => {
          const percent = Math.floor(fraction * 100)
          if (percent > told) {
            told = percent
            onKeyProgress(percent / 100)
          }
        }
      : undefined,
  })
  return key
}

/** A key for a password with a new salt. */
export async function newBackupKey(password: string, options: KeyOptions = {}): Promise<BackupKey> {
  const wrong = backupPasswordError(password)
  if (wrong) throw new ShopError(wrong)
  const kdf: KdfParams = { name: 'scrypt', ...(options.cost ?? BACKUP_KDF_COST), salt: bytesToHex(randomBytes(SALT_BYTES)) }
  return { key: await deriveBackupKey(password, kdf, options.onKeyProgress), kdf }
}

export async function saveBackupKey(db: SqlDriver, key: BackupKey): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.run('INSERT OR REPLACE INTO local_meta (key, value) VALUES (?, ?)', [META_KDF, JSON.stringify(key.kdf)])
    await tx.run('INSERT OR REPLACE INTO local_meta (key, value) VALUES (?, ?)', [META_KEY, bytesToHex(key.key)])
  })
}

/** The key kept on this phone, or null when no backup password has been set. */
export async function storedBackupKey(db: SqlDriver): Promise<BackupKey | null> {
  const rows = await db.all<{ key: string; value: string }>('SELECT key, value FROM local_meta WHERE key IN (?, ?)', [META_KDF, META_KEY])
  const kdfText = rows.find((r) => r.key === META_KDF)?.value
  const keyText = rows.find((r) => r.key === META_KEY)?.value
  if (!kdfText || !keyText) return null
  try {
    const kdf: unknown = JSON.parse(kdfText)
    const key = hexToBytes(keyText)
    return kdfIsSane(kdf) && key.length === KEY_BYTES ? { key, kdf } : null
  } catch {
    return null
  }
}

/** Sets (or changes) the backup password. From now on backups are made with its key. */
export async function setBackupPassword(ctx: Ctx, password: string, options: KeyOptions = {}): Promise<void> {
  await saveBackupKey(ctx.db, await newBackupKey(password, options))
}

export async function hasBackupPassword(ctx: Ctx): Promise<boolean> {
  return (await storedBackupKey(ctx.db)) !== null
}

/** Whether this is the backup password that was set on this phone. */
export async function checkBackupPassword(ctx: Ctx, password: string, options: Pick<KeyOptions, 'onKeyProgress'> = {}): Promise<boolean> {
  const stored = await storedBackupKey(ctx.db)
  if (!stored || typeof password !== 'string') return false
  const key = await deriveBackupKey(password, stored.kdf, options.onKeyProgress)
  return keyMatches(key, keyCheckOf(stored.key))
}
