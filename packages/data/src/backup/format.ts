import { xchacha20poly1305 } from '@noble/ciphers/chacha'
import { randomBytes } from '@noble/ciphers/webcrypto'
import { hmac } from '@noble/hashes/hmac'
import { sha256 } from '@noble/hashes/sha256'
import { bytesToHex, concatBytes, hexToBytes, utf8ToBytes } from '@noble/hashes/utils'
import { deflateSync, inflateSync } from 'fflate'
import { ShopError } from '../context'
import type { SqlValue } from '../driver'
import type { ByteSource } from './streams'

/*
 * The backup file (".posbackup"), format 1.
 *
 *   MAGIC "SHOPBAK1" (8 bytes)
 *   header length (4 bytes, big-endian)
 *   header: JSON, UTF-8, not encrypted (see BackupHeader). It says what the
 *     file is before the password is typed: shop, phone, date, row counts.
 *   SHA-256 of everything above (32 bytes): finds a damaged header. It is not
 *     what protects the header from being changed on purpose; the frames are.
 *   frames, one after another, until the end frame:
 *     kind (1 byte: 1 = rows, 2 = end) | counter (4) | length (4) | nonce (24)
 *     | `length` bytes: XChaCha20-Poly1305 of the deflated JSON
 *   nothing after the end frame.
 *
 * A rows frame holds up to `pageRows` rows of one table:
 *   { "t": table, "c": [columns], "r": [[values in column order], …] }
 * Text, numbers and null are written as they are; bytes as { "b": hex }.
 * The end frame holds { "frames": n, "rows": n, "counts": { table: n } }.
 *
 * Every frame is sealed with the key made from the backup password (scrypt,
 * its cost and salt are in the header) and a fresh random nonce. The
 * associated data is the header's SHA-256, the frame's kind and its counter
 * (0, 1, 2…), so a frame cannot be changed, moved, left out or taken from
 * another file, and a changed header makes every frame fail. A file without
 * its end frame is refused, so a cut-off copy is never restored.
 *
 * The header also carries a key check (HMAC-SHA-256 of a fixed text under
 * the key), so a wrong password is told apart from a damaged file.
 *
 * All encryption, hashing and compression is done by @noble/ciphers,
 * @noble/hashes and fflate. Nothing here is a cipher of our own.
 */

export const BACKUP_FORMAT = 1
export const BACKUP_MAGIC = utf8ToBytes('SHOPBAK1')
const HASH_BYTES = 32
const NONCE_BYTES = 24
const TAG_BYTES = 16
const FRAME_HEAD_BYTES = 1 + 4 + 4 + NONCE_BYTES
/** No honest header or frame is near these sizes; larger means a damaged length. */
const MAX_HEADER_BYTES = 1024 * 1024
const MAX_FRAME_BYTES = 64 * 1024 * 1024

export const FRAME_ROWS = 1
export const FRAME_END = 2

export interface KdfParams {
  name: 'scrypt'
  N: number
  r: number
  p: number
  /** Hex. */
  salt: string
}

export interface BackupHeader {
  app: 'shop-backup'
  format: number
  /** Random, so no two files have the same header. Hex. */
  fileId: string
  /** Newest schema version of the database the backup was made from. */
  schemaVersion: number
  /** UTC, ISO 8601. */
  createdAt: string
  /** The phone the backup came from. A restore gives the new phone this identity. */
  device: { id: string; name: string; billLetter: string }
  shopName: string | null
  kdf: KdfParams
  /** Hex. Tells a wrong password from a damaged file. */
  keyCheck: string
  cipher: 'xchacha20-poly1305'
  compression: 'deflate'
  pageRows: number
  /** The tables in the file, in the order they were written. */
  tables: string[]
  counts: Record<string, number>
  totalRows: number
}

export interface BackupEnd {
  frames: number
  rows: number
  counts: Record<string, number>
}

export interface RowsPage {
  table: string
  columns: string[]
  rows: SqlValue[][]
}

export const SENTENCES = {
  notBackup: 'This file is not a backup made by this app.',
  damaged: 'The backup file is damaged and cannot be restored.',
  cutOff: 'The backup file is not complete. Copy it to this phone again and try once more.',
  newerApp: 'This backup was made by a newer version of the app. Update the app on this phone first, then restore.',
} as const

const damaged = () => new ShopError(SENTENCES.damaged)

// ---- small helpers ----

function uint32(value: number): Uint8Array {
  const out = new Uint8Array(4)
  new DataView(out.buffer).setUint32(0, value)
  return out
}

const readUint32 = (bytes: Uint8Array, at: number): number => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(at)

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i]
  return diff === 0
}

const NAME = /^[a-z_][a-z0-9_]*$/
export const isName = (value: unknown): value is string => typeof value === 'string' && NAME.test(value)
const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0
const isHex = (value: unknown, bytes: number): value is string => typeof value === 'string' && value.length === bytes * 2 && /^[0-9a-f]*$/.test(value)

// ---- key check ----

export function keyCheckOf(key: Uint8Array): string {
  return bytesToHex(hmac(sha256, key, utf8ToBytes('shop-backup key check')).subarray(0, 16))
}

export function keyMatches(key: Uint8Array, keyCheck: string): boolean {
  return sameBytes(utf8ToBytes(keyCheckOf(key)), utf8ToBytes(keyCheck))
}

// ---- header ----

/** The bytes of the header as they go into the file, and the associated data that binds every frame to it. */
export function encodeHeader(header: BackupHeader): { bytes: Uint8Array; binding: Uint8Array } {
  const json = utf8ToBytes(JSON.stringify(header))
  const head = concatBytes(BACKUP_MAGIC, uint32(json.length), json)
  const binding = sha256(head)
  return { bytes: concatBytes(head, binding), binding }
}

/** The KDF cost a file may ask for. Outside this it is not a file of ours (and could ask for all the phone's memory). */
export function kdfIsSane(kdf: unknown): kdf is KdfParams {
  const k = kdf as Partial<KdfParams> | null
  if (!k || k.name !== 'scrypt' || !isHex(k.salt, 16)) return false
  if (!Number.isInteger(k.N) || !Number.isInteger(k.r) || !Number.isInteger(k.p)) return false
  const { N, r, p } = k as KdfParams
  return N >= 2 ** 10 && N <= 2 ** 20 && (N & (N - 1)) === 0 && r >= 1 && r <= 16 && p >= 1 && p <= 4 && 128 * N * r * p <= 2 ** 30
}

function checkedHeader(value: unknown): BackupHeader {
  const h = value as Partial<BackupHeader> | null
  if (!h || typeof h !== 'object' || h.app !== 'shop-backup' || !isCount(h.format)) throw new ShopError(SENTENCES.notBackup)
  if (h.format > BACKUP_FORMAT) throw new ShopError(SENTENCES.newerApp)
  const device = h.device
  const good =
    isHex(h.fileId, 16) && isCount(h.schemaVersion) && h.schemaVersion >= 1 && typeof h.createdAt === 'string' && !Number.isNaN(Date.parse(h.createdAt)) &&
    !!device && typeof device.id === 'string' && device.id !== '' && typeof device.name === 'string' && typeof device.billLetter === 'string' &&
    (h.shopName === null || typeof h.shopName === 'string') && kdfIsSane(h.kdf) && isHex(h.keyCheck, 16) &&
    h.cipher === 'xchacha20-poly1305' && h.compression === 'deflate' && isCount(h.pageRows) && isCount(h.totalRows) &&
    Array.isArray(h.tables) && h.tables.every(isName) && new Set(h.tables).size === h.tables.length &&
    !!h.counts && typeof h.counts === 'object' && Object.keys(h.counts).length === h.tables.length && h.tables.every((t) => isCount((h.counts as Record<string, unknown>)[t])) &&
    h.tables.reduce((sum, t) => sum + (h.counts as Record<string, number>)[t], 0) === h.totalRows
  if (!good) throw damaged()
  return h as BackupHeader
}

/** Reads a source so that an early end is told apart from damage. */
export class Reader {
  /** Bytes taken from the source so far. */
  bytesRead = 0
  constructor(private readonly source: ByteSource) {}

  /** Up to `length` bytes. */
  async some(length: number): Promise<Uint8Array> {
    const piece = await this.source.read(length)
    this.bytesRead += piece.length
    return piece
  }

  async exact(length: number): Promise<Uint8Array> {
    const piece = await this.some(length)
    if (piece.length !== length) throw new ShopError(SENTENCES.cutOff)
    return piece
  }
}

export async function readHeader(reader: Reader): Promise<{ header: BackupHeader; binding: Uint8Array }> {
  const start = await reader.some(BACKUP_MAGIC.length + 4)
  if (start.length < BACKUP_MAGIC.length || !sameBytes(start.subarray(0, BACKUP_MAGIC.length), BACKUP_MAGIC)) throw new ShopError(SENTENCES.notBackup)
  if (start.length < BACKUP_MAGIC.length + 4) throw new ShopError(SENTENCES.cutOff)
  const length = readUint32(start, BACKUP_MAGIC.length)
  if (length < 2 || length > MAX_HEADER_BYTES) throw damaged()
  const json = await reader.exact(length)
  const sum = await reader.exact(HASH_BYTES)
  const binding = sha256(concatBytes(start, json))
  if (!sameBytes(sum, binding)) throw damaged()
  let parsed: unknown
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(json))
  } catch {
    throw damaged()
  }
  return { header: checkedHeader(parsed), binding }
}

// ---- frames ----

const associated = (binding: Uint8Array, kind: number, counter: number): Uint8Array => concatBytes(binding, Uint8Array.of(kind), uint32(counter))

/** One sealed frame, ready to be written. */
export function sealFrame(key: Uint8Array, binding: Uint8Array, kind: number, counter: number, content: unknown, level: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9): Uint8Array {
  const packed = deflateSync(utf8ToBytes(JSON.stringify(content)), { level })
  const nonce = randomBytes(NONCE_BYTES)
  const sealed = xchacha20poly1305(key, nonce, associated(binding, kind, counter)).encrypt(packed)
  return concatBytes(Uint8Array.of(kind), uint32(counter), uint32(sealed.length), nonce, sealed)
}

/** Reads and opens the frame that must come next. Anything out of place is refused. */
export async function openFrame(reader: Reader, key: Uint8Array, binding: Uint8Array, counter: number): Promise<{ kind: number; content: unknown }> {
  const head = await reader.exact(FRAME_HEAD_BYTES)
  const kind = head[0]
  const length = readUint32(head, 5)
  if ((kind !== FRAME_ROWS && kind !== FRAME_END) || readUint32(head, 1) !== counter || length < TAG_BYTES || length > MAX_FRAME_BYTES) throw damaged()
  const sealed = await reader.exact(length)
  try {
    const packed = xchacha20poly1305(key, head.subarray(9, 9 + NONCE_BYTES), associated(binding, kind, counter)).decrypt(sealed)
    return { kind, content: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(inflateSync(packed))) }
  } catch {
    throw damaged()
  }
}

// ---- rows ----

type Packed = string | number | null | { b: string } | { f: string }

function packValue(value: unknown): Packed {
  if (value === null || value === undefined) return null
  if (typeof value === 'string') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value : { f: String(value) }
  if (value instanceof Uint8Array) return { b: bytesToHex(value) }
  if (value instanceof ArrayBuffer) return { b: bytesToHex(new Uint8Array(value)) }
  if (typeof value === 'boolean') return value ? 1 : 0
  throw new Error(`A value of kind ${typeof value} cannot be put in a backup.`)
}

function unpackValue(value: unknown): SqlValue {
  if (value === null || typeof value === 'string' || typeof value === 'number') return value
  if (value && typeof value === 'object') {
    const v = value as { b?: unknown; f?: unknown }
    if (typeof v.b === 'string') return hexToBytes(v.b)
    if (v.f === 'Infinity') return Infinity
    if (v.f === '-Infinity') return -Infinity
    if (v.f === 'NaN') return null // SQLite keeps no NaN
  }
  throw damaged()
}

export function packRows(table: string, rows: ReadonlyArray<Record<string, unknown>>): { t: string; c: string[]; r: Packed[][] } {
  const columns = rows.length > 0 ? Object.keys(rows[0]) : []
  return { t: table, c: columns, r: rows.map((row) => columns.map((column) => packValue(row[column]))) }
}

export function unpackRows(content: unknown): RowsPage {
  const page = content as { t?: unknown; c?: unknown; r?: unknown } | null
  if (!page || !isName(page.t) || !Array.isArray(page.c) || !page.c.every(isName) || !Array.isArray(page.r)) throw damaged()
  const columns = page.c as string[]
  const rows = (page.r as unknown[]).map((row) => {
    if (!Array.isArray(row) || row.length !== columns.length) throw damaged()
    return row.map(unpackValue)
  })
  if (rows.length > 0 && columns.length === 0) throw damaged()
  return { table: page.t, columns, rows }
}

export function checkedEnd(content: unknown): BackupEnd {
  const end = content as Partial<BackupEnd> | null
  if (!end || !isCount(end.frames) || !isCount(end.rows) || !end.counts || typeof end.counts !== 'object' || !Object.values(end.counts).every(isCount)) throw damaged()
  return end as BackupEnd
}
