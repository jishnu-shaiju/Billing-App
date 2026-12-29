import { Capacitor, registerPlugin } from '@capacitor/core'

/*
 * Files (android/app/src/main/java/…/ShopFilesPlugin.kt), without access to
 * the phone's whole storage:
 * - backups are written to the public folder Documents/ShopBackups;
 * - any other file comes in through Android's file picker;
 * - files and text go out through the share sheet, pages through Android's
 *   print service (a printer, or "Save as PDF").
 *
 * Important: listBackupFiles() shows only the files THIS install of the app
 * wrote. After the app is removed and installed again (or on a new phone)
 * the old files are still in Documents/ShopBackups but Android no longer
 * shows them to the app, so restore must use pickFile().
 *
 * Failures are plain English sentences (FILE_MESSAGES) for translation.
 */
export interface BackupFile {
  name: string
  bytes: number
  /** When it was last changed, in milliseconds since 1970. */
  modified: number
  /** The file's address on this phone, for openBackupFile, deleteBackupFile and shareFile. */
  uri: string
}

export interface OpenedFile {
  name: string
  /** Size in bytes, or -1 when the app that owns the file does not say. */
  bytes: number
  source: {
    /** The next `length` bytes (at most 4 MB a call). Fewer bytes than asked for means the end of the file. */
    read(length: number): Promise<Uint8Array>
  }
  /** Closes the file. Always call it, also after a failure. */
  release(): Promise<void>
}

export interface BackupSink {
  write(chunk: Uint8Array): Promise<void>
  /** Makes the file visible in Documents/ShopBackups. Android may change the name (adds " (1)") when it is taken. */
  finish(): Promise<{ name: string; bytes: number; uri: string }>
  /** Throws the unfinished file away. */
  abort(): Promise<void>
}

interface Opened {
  handle: string
  name: string
  bytes: number
}

interface ShopFilesPlugin {
  backupBegin(options: { name: string }): Promise<{ handle: string }>
  backupAppend(options: { handle: string; data: string }): Promise<{ bytes: number }>
  backupFinish(options: { handle: string }): Promise<{ name: string; bytes: number; uri: string }>
  backupAbort(options: { handle: string }): Promise<void>
  backupList(): Promise<{ files: BackupFile[] }>
  backupDelete(options: { uri: string }): Promise<{ deleted: boolean }>
  pick(options: { mimeTypes?: string[] }): Promise<Opened>
  openForRead(options: { uri: string }): Promise<Opened>
  read(options: { handle: string; offset?: number; length: number }): Promise<{ data: string; done: boolean }>
  release(options: { handle: string }): Promise<void>
  tempWrite(options: { name: string; data: string; append: boolean }): Promise<{ bytes: number }>
  tempDelete(options: { name: string }): Promise<{ deleted: boolean }>
  tempPath(options: { name: string }): Promise<{ path: string; exists: boolean; bytes: number }>
  share(options: { uri?: string; tempName?: string; mimeType: string; title: string; text?: string }): Promise<{ shown: boolean }>
  printHtml(options: { html: string; jobName: string }): Promise<{ shown: boolean }>
}

/** Every sentence the files plugin can reject with ('cancelled' never reaches a screen: pickFile returns null). */
export const FILE_MESSAGES = [
  'The app is not allowed to save files on this phone.',
  "The phone's storage is not available.",
  'The backup file could not be created.',
  "The file could not be written. The phone's storage may be full.",
  'This file is no longer open.',
  'The file could not be opened.',
  'The file could not be read.',
  'The file was not found.',
  'This is not a backup file made by this app.',
  'No app on this phone can choose a file.',
  'No app on this phone can receive this.',
  'Printing is not available on this phone.',
  'Files can be saved and opened only in the Android app.',
] as const

const plugin = registerPlugin<ShopFilesPlugin>('ShopFiles')
const native = (): boolean => Capacitor.isNativePlatform()
const notHere = (): Promise<never> => Promise.reject(new Error('Files can be saved and opened only in the Android app.'))

/** Bytes sent to the phone in one call; base64 text of this size crosses the bridge comfortably. */
const PIECE = 512 * 1024

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/**
 * Starts a new file in Documents/ShopBackups. Nothing is visible there until
 * finish(); after a failure call abort(). The name may hold letters, digits,
 * spaces and _ . - ( ).
 */
export async function backupSink(name: string): Promise<BackupSink> {
  if (!native()) return notHere()
  const { handle } = await plugin.backupBegin({ name })
  return {
    async write(chunk) {
      for (let at = 0; at < chunk.length; at += PIECE) {
        await plugin.backupAppend({ handle, data: toBase64(chunk.subarray(at, at + PIECE)) })
      }
    },
    finish: () => plugin.backupFinish({ handle }),
    abort: () => plugin.backupAbort({ handle }),
  }
}

/** The backup files this install of the app wrote, newest first (see the note at the top about reinstalling). */
export async function listBackupFiles(): Promise<BackupFile[]> {
  if (!native()) return []
  return (await plugin.backupList()).files
}

/** Removes one backup file from the phone (thinning out old automatic backups). */
export async function deleteBackupFile(uri: string): Promise<boolean> {
  if (!native()) return notHere()
  return (await plugin.backupDelete({ uri })).deleted
}

function opened(file: Opened): OpenedFile {
  let released = false
  return {
    name: file.name,
    bytes: file.bytes,
    source: {
      // No offset is sent: the phone keeps the place, so reading on is cheap.
      read: async (length) => fromBase64((await plugin.read({ handle: file.handle, length })).data),
    },
    release: async () => {
      if (released) return
      released = true
      await plugin.release({ handle: file.handle })
    },
  }
}

/**
 * Lets the user choose any file with Android's file picker (restore, import).
 * Resolves with null when they back out without choosing.
 */
export async function pickFile(mimeTypes?: string[]): Promise<OpenedFile | null> {
  if (!native()) return notHere()
  try {
    return opened(await plugin.pick(mimeTypes && mimeTypes.length ? { mimeTypes } : {}))
  } catch (error) {
    if (String((error as { message?: unknown } | null)?.message ?? error) === 'cancelled') return null
    throw error
  }
}

/** Opens a file from listBackupFiles() for reading. */
export async function openBackupFile(uri: string): Promise<OpenedFile> {
  if (!native()) return notHere()
  return opened(await plugin.openForRead({ uri }))
}

/** Reads the rest of an opened file into memory. For small files only; it does not release the file. */
export async function readAll(file: OpenedFile): Promise<Uint8Array> {
  const parts: Uint8Array[] = []
  let total = 0
  for (;;) {
    const part = await file.source.read(PIECE)
    parts.push(part)
    total += part.length
    if (part.length < PIECE) break
  }
  const whole = new Uint8Array(total)
  let at = 0
  for (const part of parts) {
    whole.set(part, at)
    at += part.length
  }
  return whole
}

/** Writes a private working file (replacing one of the same name). Names: letters, digits and _ . - only. */
export async function writeTemp(name: string, bytes: Uint8Array): Promise<void> {
  if (!native()) return notHere()
  let at = 0
  do {
    await plugin.tempWrite({ name, data: toBase64(bytes.subarray(at, at + PIECE)), append: at > 0 })
    at += PIECE
  } while (at < bytes.length)
}

/** Adds bytes to the end of a private working file (creating it when missing). */
export async function appendTemp(name: string, bytes: Uint8Array): Promise<void> {
  if (!native()) return notHere()
  for (let at = 0; at < bytes.length; at += PIECE) {
    await plugin.tempWrite({ name, data: toBase64(bytes.subarray(at, at + PIECE)), append: true })
  }
}

export async function deleteTemp(name: string): Promise<void> {
  if (!native()) return
  await plugin.tempDelete({ name })
}

/**
 * Shows Android's share sheet for a backup file (`uri` from listBackupFiles
 * or backupSink().finish()) or a working file (`tempName`).
 * It resolves when the sheet is on screen. Android never tells an app whether
 * the user really sent the file, or to where.
 */
export async function shareFile(file: { uri: string } | { tempName: string }, mimeType: string, title: string, text?: string): Promise<void> {
  if (!native()) return notHere()
  await plugin.share({ ...file, mimeType, title, ...(text ? { text } : {}) })
}

/** Shares plain text (for example a bill summary) through the share sheet; in a browser it uses the browser's own share when there is one. */
export async function shareText(title: string, text: string): Promise<void> {
  if (native()) {
    await plugin.share({ mimeType: 'text/plain', title, text })
    return
  }
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    await navigator.share({ title, text })
    return
  }
  return notHere()
}

/**
 * Hands a whole HTML page to Android's print screen (A4 by default), where it
 * can be printed or saved as a PDF. Scripts in the page do not run and nothing
 * is loaded from the network: put styles in the page and pictures as data: URLs.
 * Resolves when the print screen is shown, not when the paper is out.
 */
export async function printHtml(html: string, jobName: string): Promise<void> {
  if (!native()) return notHere()
  await plugin.printHtml({ html, jobName })
}
