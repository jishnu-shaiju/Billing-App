import Database from 'better-sqlite3'
import type { SqlDriver } from '@shop/data'
import { blankRaster } from '@shop/printing'
import { betterSqliteDriver } from '../../../packages/data/src/drivers/betterSqlite'
import type { BackupFile, PhoneNotice, PickedFile, Platform } from '../src/platform/types'

/*
 * A stand-in for the phone: databases in memory (kept by name, like files),
 * a backups folder, a file picker that hands out what the test put there, a
 * printer that records what it was sent.
 */
export interface FakePhone {
  platform: Platform
  printed: Array<{ address: string; bytes: Uint8Array }>
  shared: Array<{ title: string; text?: string; uri?: string; tempName?: string; mimeType?: string }>
  /** Pages handed to Android's print screen. */
  pages: Array<{ html: string; jobName: string }>
  backups: Map<string, Uint8Array>
  /** The file the picker gives next. */
  pickNext: (name: string, bytes: Uint8Array) => void
  printer: { on: boolean; paired: Array<{ name: string; address: string }> }
  reloads: number
  fingerOk: boolean
  temp: Map<string, Uint8Array>
  /** Reminders waiting to be shown, and whether Android lets the app show any ('ask': the person says yes when asked; 'never': says no). */
  notices: PhoneNotice[]
  notifyAllowed: boolean | 'ask' | 'never'
  /** What the "speak now" window hears next, in order; nothing queued means the person closed it. */
  speechNext: string[]
  speechAsked: Array<{ lang: 'en' | 'ml'; prompt: string }>
}

function fileFrom(name: string, bytes: Uint8Array): PickedFile {
  let at = 0
  return {
    name, bytes: bytes.length,
    source: { read: async (length) => { const part = bytes.subarray(at, at + length); at += part.length; return part } },
    release: async () => undefined,
  }
}

export function fakePhone(): FakePhone {
  const databases = new Map<string, Database.Database>()
  let picked: { name: string; bytes: Uint8Array } | null = null
  const open = (name: string): { db: SqlDriver; sqliteVersion: string } => {
    let raw = databases.get(name)
    if (!raw) { raw = new Database(':memory:'); databases.set(name, raw) }
    const driver = betterSqliteDriver(raw)
    // Closing the driver does not throw the memory database away: a real file would still be there.
    return { db: { ...driver, close: async () => undefined } as SqlDriver, sqliteVersion: 'test' }
  }
  const phone: FakePhone = {
    printed: [], shared: [], pages: [], backups: new Map(), reloads: 0, fingerOk: true, temp: new Map(),
    notices: [], notifyAllowed: true, speechNext: [], speechAsked: [],
    printer: { on: true, paired: [{ name: 'KP307', address: '00:11:22:33:44:55' }] },
    pickNext: (name, bytes) => { picked = { name, bytes } },
    platform: {
      native: true,
      openDatabase: async (name) => open(name),
      deleteDatabase: async (name) => { databases.get(name)?.close(); databases.delete(name) },
      openForeignDatabase: async (tempName) => {
        const bytes = phone.temp.get(tempName)
        if (!bytes) throw new Error('The file was not found.')
        return betterSqliteDriver(new Database(Buffer.from(bytes)))
      },
      printer: {
        status: async () => ({ supported: true, enabled: true, permission: 'granted' }),
        askPermission: async () => ({ supported: true, enabled: true, permission: 'granted' }),
        paired: async () => phone.printer.paired,
        send: async (address, bytes) => {
          if (!phone.printer.on) throw new Error('The printer is switched off or out of range.')
          phone.printed.push({ address, bytes })
        },
        openSettings: async () => undefined,
      },
      files: {
        backupSink: async (name) => {
          const parts: Uint8Array[] = []
          return {
            write: async (chunk) => { parts.push(Uint8Array.from(chunk)) },
            finish: async () => {
              const all = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0))
              let at = 0
              for (const p of parts) { all.set(p, at); at += p.length }
              phone.backups.set(name, all)
              return { name, bytes: all.length, uri: `backup:${name}` }
            },
            abort: async () => undefined,
          }
        },
        listBackups: async (): Promise<BackupFile[]> => [...phone.backups].map(([name, bytes]) => ({ name, bytes: bytes.length, modified: Date.now(), uri: `backup:${name}` })),
        deleteBackup: async (uri) => { phone.backups.delete(uri.replace('backup:', '')) },
        openBackup: async (uri) => fileFrom(uri.replace('backup:', ''), phone.backups.get(uri.replace('backup:', '')) ?? new Uint8Array()),
        pickFile: async () => {
          if (!picked) return null
          const file = fileFrom(picked.name, picked.bytes)
          picked = null
          return file
        },
        writeTemp: async (name, bytes, append) => {
          const before = append ? phone.temp.get(name) ?? new Uint8Array() : new Uint8Array()
          const all = new Uint8Array(before.length + bytes.length)
          all.set(before)
          all.set(bytes, before.length)
          phone.temp.set(name, all)
        },
        deleteTemp: async (name) => { phone.temp.delete(name) },
        shareFile: async (file) => { phone.shared.push({ title: file.title, uri: file.uri, tempName: file.tempName, mimeType: file.mimeType }) },
        shareText: async (title, text) => { phone.shared.push({ title, text }) },
        printHtml: async (html, jobName) => { phone.pages.push({ html, jobName }) },
      },
      biometric: { available: async () => true, confirm: async () => phone.fingerOk },
      notify: {
        allowed: async () => phone.notifyAllowed === true,
        ask: async () => { if (phone.notifyAllowed === 'ask') phone.notifyAllowed = true; return phone.notifyAllowed === true },
        // The same id again replaces the earlier one, as on the phone.
        schedule: async (list) => { phone.notices = [...phone.notices.filter((old) => !list.some((next) => next.id === old.id)), ...list] },
        clear: async () => { phone.notices = [] },
      },
      speech: {
        available: async () => true,
        listen: async (lang, prompt) => { phone.speechAsked.push({ lang, prompt }); return phone.speechNext.shift() ?? '' },
      },
      // Draws nothing: enough to prove a Malayalam line goes out as a picture.
      rasterize: (_line, widthDots) => blankRaster(widthDots, 30),
      reload: () => { phone.reloads += 1 },
    },
  }
  return phone
}
