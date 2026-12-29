import { isClockTime } from '@shop/core/cashRegister'
import { cashCloseReminder } from './cashRegister'
import type { Ctx } from './context'
import { duesOverview } from './customerCredit'
import { getSettings } from './settings'
import { expiryWarnings } from './stockTasks/expiry'
import { stockTableTotals } from './stockTasks/table'

/*
 * What deserves a reminder on the phone. Only a list: nothing is written
 * and nothing is sent from here. Each rule asks the function the Home screen
 * already uses, so a reminder never says something Home does not.
 * The sentences are English with {placeholders}; the app puts them in the
 * screen language.
 */

export type ReminderKind = 'backup' | 'closeDay' | 'followUp' | 'outOfStock' | 'expiry' | 'alterations'

export interface Reminder {
  /** The same for the same matter every time, so a newer one replaces the older. */
  id: string
  kind: ReminderKind
  title: string
  titleVars: Record<string, string | number>
  body: string
  bodyVars: Record<string, string | number>
  /** When to tell (ISO time), or null: it is true now, tell at the next good moment. */
  at: string | null
}

export interface RemindersInput {
  /** As flows/backup.ts backupState gives it: the backup history is read in the app layer. */
  backup?: { hasPassword: boolean; remind: boolean; daysSinceSent: number | null }
  /** Alteration orders, when the shop takes them (alterationCounts). */
  alterations?: { dueToday: number; late: number }
}

/** The hour customers are called about money. */
export const FOLLOW_UP_TIME = '10:00'

/** Today at a clock time on the phone's own clock. */
function todayAt(now: Date, time: string): Date {
  const [hours, minutes] = time.split(':').map(Number)
  const at = new Date(now)
  at.setHours(hours, minutes, 0, 0)
  return at
}

export async function remindersDue(ctx: Ctx, input: RemindersInput = {}): Promise<Reminder[]> {
  const now = ctx.now()
  const out: Reminder[] = []
  const add = (kind: ReminderKind, id: string, title: string, body: string, bodyVars: Record<string, string | number> = {}, at: Date | null = null) =>
    out.push({ id, kind, title, titleVars: {}, body, bodyVars, at: at && at.getTime() > now.getTime() ? at.toISOString() : null })

  const backup = input.backup
  if (backup && backup.hasPassword && backup.remind) {
    if (backup.daysSinceSent === null) add('backup', 'backup', 'Send a backup', 'No backup has left this phone yet. If the phone is lost, the shop’s data is lost.')
    else add('backup', 'backup', 'Send a backup', 'No backup has left this phone for {days} days.', { days: backup.daysSinceSent })
  }

  const [close, settings] = await Promise.all([cashCloseReminder(ctx), getSettings(ctx)])
  if (close.due) add('closeDay', 'close-day', 'Close the day', 'The register day is still open. Count the cash and close it.')
  // Still open but not yet time: tell at the shop's closing reminder time, in case it is forgotten.
  else if (close.openedAt && isClockTime(settings.closeReminderTime)) add('closeDay', 'close-day', 'Close the day', 'The register day is still open. Count the cash and close it.', {}, todayAt(now, settings.closeReminderTime))

  const followUps = (await duesOverview(ctx)).totals.followUps
  if (followUps > 0) add('followUp', 'follow-up', 'Money to collect', '{count} customers to follow up today.', { count: followUps }, todayAt(now, FOLLOW_UP_TIME))

  const stock = await stockTableTotals(ctx)
  if (stock.out > 0) add('outOfStock', 'out-of-stock', 'Out of stock', '{count} products have run out of stock.', { count: stock.out })

  const expiry = await expiryWarnings(ctx)
  if (expiry.expired.length > 0) add('expiry', 'expiry', 'Expiry dates', '{expired} batches are past their expiry date and {soon} more expire within {days} days.', { expired: expiry.expired.length, soon: expiry.expiringSoon.length, days: expiry.withinDays })
  else if (expiry.expiringSoon.length > 0) add('expiry', 'expiry', 'Expiry dates', '{count} batches expire within {days} days.', { count: expiry.expiringSoon.length, days: expiry.withinDays })

  const alterations = input.alterations
  if (alterations && alterations.dueToday + alterations.late > 0) add('alterations', 'alterations', 'Alteration orders', '{today} alteration orders are due today and {late} are late.', { today: alterations.dueToday, late: alterations.late })

  return out
}
