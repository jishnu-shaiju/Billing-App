import { createCanvasRasterizer } from '@shop/printing'
import { biometricAvailable, confirmBiometric } from './biometric'
import { askPrinterPermission, openBluetoothSettings, pairedPrinters, printerStatus, sendToPrinter } from './btPrinter'
import { appendTemp, backupSink, deleteBackupFile, deleteTemp, listBackupFiles, openBackupFile, pickFile, printHtml, shareFile, shareText, writeTemp } from './files'
import { deleteDatabase, openForeignDatabase } from './foreignDb'
import { phoneNotifier } from './notify'
import { openShopDatabase } from './shopSqlite'
import { listenOnce, speechAvailable } from './speech'
import type { Platform } from './types'

/* The phone, through the app's own Kotlin plugins. In a desktop browser the same calls answer "works only in the Android app". */
export function nativePlatform(isNative: boolean): Platform {
  return {
    native: isNative,
    openDatabase: openShopDatabase,
    deleteDatabase: async (name) => { await deleteDatabase(name) },
    openForeignDatabase,
    printer: {
      status: printerStatus,
      askPermission: askPrinterPermission,
      paired: pairedPrinters,
      send: (address, bytes) => sendToPrinter(address, bytes),
      openSettings: openBluetoothSettings,
    },
    files: {
      backupSink,
      listBackups: listBackupFiles,
      deleteBackup: async (uri) => { await deleteBackupFile(uri) },
      openBackup: openBackupFile,
      pickFile,
      writeTemp: (name, bytes, append) => (append ? appendTemp(name, bytes) : writeTemp(name, bytes)),
      deleteTemp,
      shareFile: (file) => shareFile(file.uri ? { uri: file.uri } : { tempName: file.tempName ?? '' }, file.mimeType, file.title, file.text),
      shareText,
      printHtml,
    },
    biometric: {
      available: async () => (await biometricAvailable()).available,
      confirm: confirmBiometric,
    },
    notify: phoneNotifier,
    speech: { available: speechAvailable, listen: listenOnce },
    rasterize: typeof document === 'undefined' ? undefined : createCanvasRasterizer(),
    reload: () => window.location.reload(),
  }
}
