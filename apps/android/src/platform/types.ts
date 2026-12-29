import type { SqlDriver } from '@shop/data'
import type { Rasterizer } from '@shop/printing'

/*
 * What the screens need from the phone itself. The real one (native.ts) talks
 * to the app's Kotlin plugins; tests and a desktop browser get stand-ins.
 * Screens never call a plugin directly.
 */

export interface PrinterStatus {
  supported: boolean
  enabled: boolean
  permission: 'granted' | 'denied' | 'prompt'
}

export interface PairedPrinter {
  name: string
  address: string
  printerLike?: boolean
}

export interface ByteSource {
  /** Fewer bytes than asked for means the end. */
  read(length: number): Promise<Uint8Array>
}

export interface PickedFile {
  name: string
  bytes: number
  source: ByteSource
  release(): Promise<void>
}

export interface BackupFile {
  name: string
  bytes: number
  /** Milliseconds since 1970. */
  modified: number
  uri: string
}

export interface BackupSink {
  write(chunk: Uint8Array): Promise<void>
  finish(): Promise<{ name: string; bytes: number; uri: string }>
  abort(): Promise<void>
}

/** One reminder for the phone to show. Without `at` it is shown at once. */
export interface PhoneNotice {
  /** The same number again replaces the earlier one. */
  id: number
  title: string
  body: string
  at?: Date
}

/** The phone's own notifications. Nothing leaves the phone. */
export interface Notifier {
  /** Whether Android lets this app show notifications now. */
  allowed(): Promise<boolean>
  /** Asks the person (Android 13+ shows its question once); true when allowed. */
  ask(): Promise<boolean>
  schedule(list: PhoneNotice[]): Promise<void>
  /** Takes back every reminder of this app that is still waiting. */
  clear(): Promise<void>
}

export interface Platform {
  /** True on the phone; false in a desktop browser or a test. */
  native: boolean
  openDatabase(name: string): Promise<{ db: SqlDriver; sqliteVersion: string }>
  /** Removes a database file that is not the open one (a restore that failed half way). */
  deleteDatabase(name: string): Promise<void>
  /** Opens another SQLite file (written with files.writeTemp) for reading only. */
  openForeignDatabase(tempName: string): Promise<SqlDriver>
  printer: {
    status(): Promise<PrinterStatus>
    askPermission(): Promise<PrinterStatus>
    paired(): Promise<PairedPrinter[]>
    send(address: string, bytes: Uint8Array): Promise<void>
    openSettings(): Promise<void>
  }
  files: {
    backupSink(name: string): Promise<BackupSink>
    listBackups(): Promise<BackupFile[]>
    deleteBackup(uri: string): Promise<void>
    openBackup(uri: string): Promise<PickedFile>
    /** Null when the person closed the picker without choosing. */
    pickFile(mimeTypes?: string[]): Promise<PickedFile | null>
    writeTemp(name: string, bytes: Uint8Array, append?: boolean): Promise<void>
    deleteTemp(name: string): Promise<void>
    shareFile(file: { uri?: string; tempName?: string; mimeType: string; title: string; text?: string }): Promise<void>
    shareText(title: string, text: string): Promise<void>
    printHtml(html: string, jobName: string): Promise<void>
  }
  biometric: {
    available(): Promise<boolean>
    confirm(title: string, subtitle: string, cancel: string): Promise<boolean>
  }
  notify: Notifier
  /** Saying words instead of typing them, through the phone's own "speak now" window. */
  speech: {
    available(): Promise<boolean>
    /** What was heard; empty when the person closed the window or nothing was understood. */
    listen(lang: 'en' | 'ml', prompt: string): Promise<string>
  }
  /** Draws a line of text as dots, for words the printer has no letters for (Malayalam). Without it such lines cannot be printed. */
  rasterize?: Rasterizer
  /** Restarts the screens (after a restore). */
  reload(): void
}
