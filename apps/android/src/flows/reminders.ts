import type { Lang, Vars } from '@shop/core/i18n'
import { localDay, remindersDue, type ReminderKind, type RemindersInput } from '@shop/data'
import type { Shop } from '../platform/boot'
import type { PhoneNotice } from '../platform/types'
import { backupState } from './backup'

/*
 * Reminders on the phone: a backup that is overdue, a register day left
 * open, customers to call today, stock that ran out, expiry dates.
 * They are Android's own notifications, set from what the shop's records
 * say each time the app is opened; nothing needs the internet.
 *
 * Off until the shopkeeper turns them on (kept on this phone only, like the
 * theme). Each kind is told at most once a day.
 */

type Say = (text: string, vars?: Vars) => string

const ON_KEY = 'reminders.on'
const TOLD_KEY = 'reminders.told'

/** One small number for each kind, so a newer reminder replaces the older one of its kind instead of piling up. */
export const NOTICE_IDS: Record<ReminderKind, number> = { backup: 9101, closeDay: 9102, followUp: 9103, outOfStock: 9104, expiry: 9105, alterations: 9106 }

/** Things that are simply true now are not told at night: they wait for this time in the morning. */
const MORNING = { hours: 9, minutes: 30 }
const NIGHT_FROM_HOUR = 21
const SOON_MS = 60_000

export function remindersOn(): boolean {
  try {
    return localStorage.getItem(ON_KEY) === '1'
  } catch {
    return false
  }
}

/**
 * Turns the reminders on or off on this phone. Turning on asks Android for
 * leave to show notifications. Returns whether they are on afterwards
 * (false when the person said no, and after turning off).
 */
export async function setRemindersOn(shop: Shop, on: boolean): Promise<boolean> {
  if (on && (await shop.platform.notify.ask())) {
    localStorage.setItem(ON_KEY, '1')
    return true
  }
  localStorage.removeItem(ON_KEY)
  localStorage.removeItem(TOLD_KEY)
  await shop.platform.notify.clear().catch(() => undefined)
  return false
}

/** For each kind: the day it was last set for, and the time. */
type Told = Partial<Record<ReminderKind, { day: string; at: string }>>

function told(): Told {
  try {
    const found: unknown = JSON.parse(localStorage.getItem(TOLD_KEY) ?? '{}')
    return found && typeof found === 'object' ? (found as Told) : {}
  } catch {
    return {}
  }
}

/** When to tell something that is true now: in a minute by day, the next morning by night. */
function nextGoodMoment(now: Date): Date {
  const morning = new Date(now)
  morning.setHours(MORNING.hours, MORNING.minutes, 0, 0)
  if (now.getTime() < morning.getTime()) return morning
  if (now.getHours() >= NIGHT_FROM_HOUR) return new Date(morning.getTime() + 86_400_000)
  return new Date(now.getTime() + SOON_MS)
}

/**
 * Looks at the shop and sets the phone's reminders afresh: the earlier ones
 * are taken back, so a reminder about something already done never shows.
 * Call it when the app starts, when it comes back to the front, and after
 * the day is closed or a backup is sent. Never throws. Returns what is set.
 */
export async function refreshReminders(shop: Shop, t: Say, _lang?: Lang, extra: Pick<RemindersInput, 'alterations'> = {}): Promise<PhoneNotice[]> {
  try {
    if (!remindersOn()) return []
    const notify = shop.platform.notify
    if (!(await notify.allowed())) return []
    const now = shop.ctx.now()
    const due = await remindersDue(shop.ctx, { backup: await backupState(shop), alterations: extra.alterations })
    const before = told()
    const after: Told = {}
    const list: PhoneNotice[] = []
    for (const reminder of due) {
      let at = reminder.at ? new Date(reminder.at) : nextGoodMoment(now)
      const earlier = before[reminder.kind]
      if (earlier && earlier.day === localDay(at)) {
        // Already set for that day. If its time has passed it was shown: not again today. If not, it keeps its time.
        after[reminder.kind] = earlier
        if (new Date(earlier.at).getTime() <= now.getTime()) continue
        if (!reminder.at) at = new Date(earlier.at)
      }
      after[reminder.kind] = { day: localDay(at), at: at.toISOString() }
      list.push({ id: NOTICE_IDS[reminder.kind], title: t(reminder.title, reminder.titleVars), body: t(reminder.body, reminder.bodyVars), at })
    }
    // What was told today stays remembered even when it is no longer due, so it is not told twice if it comes back.
    for (const kind of Object.keys(before) as ReminderKind[]) if (!after[kind] && before[kind]!.day >= localDay(now)) after[kind] = before[kind]
    await notify.clear()
    await notify.schedule(list)
    localStorage.setItem(TOLD_KEY, JSON.stringify(after))
    return list
  } catch {
    return []
  }
}
