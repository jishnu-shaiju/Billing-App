import { Capacitor, registerPlugin } from '@capacitor/core'

/*
 * Bluetooth printers (android/app/src/main/java/…/BtPrinterPlugin.kt).
 * The plugin only moves bytes to a paired printer over Bluetooth Classic
 * (serial port profile). It keeps the connection open, reconnects after the
 * printer has slept, and always answers within its time limit, so a print
 * that fails can be queued and never holds up a sale.
 *
 * Failures are plain English sentences (PRINTER_MESSAGES) for translation.
 */
export type PrinterPermission = 'granted' | 'denied' | 'prompt'

export interface PrinterStatus {
  /** The phone has Bluetooth (false in a desktop browser). */
  supported: boolean
  /** Bluetooth is switched on. */
  enabled: boolean
  /** 'prompt': not asked yet. 'denied': the owner must allow "Nearby devices" in Android's settings. */
  permission: PrinterPermission
}

export interface PairedPrinter {
  name: string
  /** The printer's Bluetooth address, AA:BB:CC:DD:EE:FF. This is what is saved in settings. */
  address: string
  /** A hint only: the device calls itself a printer, or does not say what it is (many cheap printers). */
  printerLike: boolean
}

export interface SendOptions {
  /** Bytes per piece, 16 to 4096. Default 512. */
  chunkSize?: number
  /** Pause between pieces in milliseconds, 0 to 200. Default 10. */
  pauseMs?: number
  /** Time allowed for the whole job, 3 to 120 seconds. Default 15 seconds plus 1 second per 10 kB. */
  timeoutMs?: number
}

interface BtPrinterPlugin {
  status(): Promise<PrinterStatus>
  requestPermission(): Promise<PrinterStatus>
  paired(): Promise<{ devices: PairedPrinter[] }>
  write(options: { address: string; data: string } & SendOptions): Promise<{ bytes: number }>
  disconnect(options: { address?: string }): Promise<void>
  openSettings(): Promise<void>
}

/** Every sentence the printer plugin can reject with. */
export const PRINTER_MESSAGES = [
  'This phone has no Bluetooth.',
  'Bluetooth is switched off.',
  'The app is not allowed to use Bluetooth.',
  'This printer is not paired with the phone.',
  'The printer is switched off or out of range.',
  'The printer stopped answering while printing.',
  'The printer did not answer in time.',
  'Bluetooth settings could not be opened.',
  'Bluetooth printing works only in the Android app.',
] as const

const plugin = registerPlugin<BtPrinterPlugin>('BtPrinter')
const native = (): boolean => Capacitor.isNativePlatform()
const notHere = (): Promise<never> => Promise.reject(new Error('Bluetooth printing works only in the Android app.'))

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

export function printerStatus(): Promise<PrinterStatus> {
  return native() ? plugin.status() : Promise.resolve({ supported: false, enabled: false, permission: 'denied' })
}

/** Shows Android's permission question when needed (Android 12+); older Android needs none. */
export function askPrinterPermission(): Promise<PrinterStatus> {
  return native() ? plugin.requestPermission() : printerStatus()
}

/** The devices already paired in Android's Bluetooth settings. Nothing is searched for. */
export async function pairedPrinters(): Promise<PairedPrinter[]> {
  if (!native()) return notHere()
  return (await plugin.paired()).devices
}

/** Sends one whole job. Resolves when every byte has been handed to the printer; rejects with a sentence otherwise. */
export async function sendToPrinter(address: string, bytes: Uint8Array, options: SendOptions = {}): Promise<void> {
  if (!native()) return notHere()
  await plugin.write({ address, data: toBase64(bytes), ...options })
}

/** Closes the connection to one printer, or to all of them. */
export function disconnectPrinter(address?: string): Promise<void> {
  return native() ? plugin.disconnect(address ? { address } : {}) : Promise.resolve()
}

/** Opens Android's Bluetooth settings so the owner can pair a printer. */
export function openBluetoothSettings(): Promise<void> {
  return native() ? plugin.openSettings() : notHere()
}
