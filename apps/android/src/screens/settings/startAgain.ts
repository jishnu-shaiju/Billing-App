import { noteStartingAgain, readShopSetup, writeShopSetup, type Actor, type KeepOptions } from '@shop/data'
import { makeBackup, sendBackup, type MadeBackup, type Progress } from '../../flows/backup'
import { useDatabase, type Shop } from '../../platform/boot'

/*
 * Starting again: "clear the trial data" and "reset to a new application".
 *
 * Neither removes anything. A backup is made first; then the app is pointed
 * at a brand-new data file and restarted. The data file used until now stays
 * on the phone, untouched, in the app's own storage under its old name
 * (shop.db for a shop that never restored or cleared before), and the backup
 * just made brings it back through More › Backup › Restore a backup.
 */

export interface StartedAgain {
  backup: MadeBackup
  /** The data file left behind, and the new one. */
  oldFile: string
  newFile: string
}

/**
 * Clears the trial data: the set-up (logins, settings, and what `keep` says)
 * is carried into a new data file. If anything fails before the switch, the
 * shop's own file is opened again as it was. The caller reloads the app.
 */
export async function clearTrialData(shop: Shop, actor: Actor, keep: KeepOptions, onProgress?: Progress): Promise<StartedAgain> {
  // A backup first. Without a backup password this stops here, and nothing has changed.
  const backup = await makeBackup(shop, 'manual', actor.name, onProgress)
  const newFile = `shop-${shop.ctx.now().getTime()}.db`
  const copy = await readShopSetup(shop.ctx, keep)
  await noteStartingAgain(shop.ctx, actor, 'clear', newFile)
  // The phone keeps one data file open at a time.
  await shop.ctx.db.close()
  let written = false
  try {
    const opened = await shop.platform.openDatabase(newFile)
    try {
      // All of it or none: a failure leaves the new file with nothing in it, and it is never used.
      await writeShopSetup(opened.db, copy, { actor, now: shop.ctx.now })
      written = true
    } finally {
      await opened.db.close()
    }
    useDatabase(newFile)
    return { backup, oldFile: shop.databaseName, newFile }
  } finally {
    if (!written) await shop.platform.openDatabase(shop.databaseName).catch(() => undefined)
  }
}

/**
 * Resets to a new application: the backup is handed to the share screen so
 * it leaves the phone, then the app is pointed at a new, empty data file. On
 * the next start it asks to set up a shop, as on a new phone.
 */
export async function resetToNew(shop: Shop, actor: Actor, shareTitle: string, onProgress?: Progress): Promise<StartedAgain> {
  const backup = await sendBackup(shop, actor.name, shareTitle, onProgress)
  const newFile = `shop-${shop.ctx.now().getTime()}.db`
  await noteStartingAgain(shop.ctx, actor, 'reset', newFile)
  await shop.ctx.db.close()
  useDatabase(newFile)
  return { backup, oldFile: shop.databaseName, newFile }
}
