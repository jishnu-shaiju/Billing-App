import { strToU8, zipSync } from 'fflate'
import { aiExport, gstPackFile, markSavedReportRun, monthEndPack, savedReportFile, savedReportsDue, tallyExport, type ReportRange, type TallyExport } from '@shop/data'
import type { Shop } from '../platform/boot'

/*
 * The accountant's files leaving the phone. Each one is built by the data
 * layer, written as a working file and handed to Android's share screen;
 * nothing is sent anywhere by the app itself.
 */

async function share(shop: Shop, file: { fileName: string; bytes: Uint8Array; mimeType: string }, title: string): Promise<void> {
  await shop.platform.files.writeTemp(file.fileName, file.bytes)
  await shop.platform.files.shareFile({ tempName: file.fileName, mimeType: file.mimeType, title })
}

/** The GST filing workbook for the dates. */
export async function shareGstPack(shop: Shop, range: ReportRange, title: string): Promise<string> {
  const file = await gstPackFile(shop.ctx, range)
  await share(shop, file, title)
  return file.fileName
}

/** What the Tally files would hold, without sending anything: to show the counts and warnings first. */
export function previewTally(shop: Shop, range: ReportRange, options?: unknown): Promise<TallyExport> {
  return tallyExport(shop.ctx, range, options)
}

/** The two Tally files in one zip (the share screen takes one file), with a note on the order to import them in. */
export async function shareTally(shop: Shop, range: ReportRange, options: unknown, title: string): Promise<TallyExport & { fileName: string }> {
  const out = await tallyExport(shop.ctx, range, options)
  const note = [
    `Tally files for ${out.from} to ${out.to}`,
    '',
    `1. Take a backup of the Tally company.`,
    `2. Import ${out.ledgersFile.fileName} (Masters).`,
    `3. Import ${out.vouchersFile.fileName} (Vouchers): ${out.build.vouchers.length} vouchers.`,
    '',
    ...out.build.warnings.map((warning) => `- ${warning}`),
    ...(out.leftOut ? [`- ${out.leftOut} entries of money that came back from a supplier or was handed back to a customer are not in these files: enter them by hand.`] : []),
    '',
  ].join('\r\n')
  const fileName = `Tally_${out.from}_to_${out.to}.zip`
  const zip = zipSync({ [out.ledgersFile.fileName]: out.ledgersFile.bytes, [out.vouchersFile.fileName]: out.vouchersFile.bytes, 'Read-me.txt': strToU8(note) }, { level: 6 })
  await share(shop, { fileName, bytes: zip, mimeType: 'application/zip' }, title)
  return { ...out, fileName }
}

/** The month-end zip for a month typed as 2026-11. */
export async function shareMonthPack(shop: Shop, month: string, title: string): Promise<{ fileName: string; files: string[]; warnings: string[] }> {
  const pack = await monthEndPack(shop.ctx, month)
  await share(shop, { fileName: pack.fileName, bytes: pack.zip, mimeType: pack.mimeType }, title)
  return { fileName: pack.fileName, files: pack.files, warnings: pack.warnings }
}

/** The file for an AI tool. Returns the ready questions, to show and copy. */
export async function shareAiExport(shop: Shop, range: ReportRange, title: string): Promise<{ fileName: string; questions: string }> {
  const file = await aiExport(shop.ctx, range)
  await share(shop, file, title)
  return { fileName: file.fileName, questions: file.questions }
}

/**
 * Saved reports on a schedule: each one not yet written this day, week or
 * month is written into Documents/ShopBackups, beside the backups. Like the
 * daily backup there is nothing running in the background: it happens when
 * the app is opened. Never throws; what went wrong is kept on the saved
 * report and it is tried again next time.
 */
export async function writeDueSavedReports(shop: Shop): Promise<number> {
  let written = 0
  try {
    if (!shop.platform.native) return 0
    for (const saved of await savedReportsDue(shop.ctx)) {
      let sink
      try {
        const file = await savedReportFile(shop.ctx, saved)
        // The folder takes letters, digits, spaces and _ . - ( ) only; "Report_" keeps these apart from the backups.
        sink = await shop.platform.files.backupSink(`Report_${file.fileName}`)
        await sink.write(file.bytes)
        const done = await sink.finish()
        sink = undefined
        await markSavedReportRun(shop.ctx, saved.id, done.name, null)
        written += 1
      } catch (problem) {
        try { await sink?.abort() } catch { /* nothing more to do with it */ }
        await markSavedReportRun(shop.ctx, saved.id, null, problem instanceof Error ? problem.message : String(problem))
      }
    }
  } catch { /* the reports stay due */ }
  return written
}
