/*
 * Settings: the "needs a look" strip at the top of the page and the set-up
 * list for a new shop. Both are worked out here from what the page already
 * has (the health check, the users, the saved settings), so they can be tested.
 */
import type { HealthItem } from './health'

export interface AttentionUser { role: string; active: boolean; mustChangePassword?: boolean; lastLoginAt?: string | null }

export interface AttentionItem {
  id: string
  status: 'bad' | 'warn'
  /** Short words for the chip. */
  title: string
  /** The longer line shown on hover. */
  detail: string
  /** The Settings tab where it is put right. */
  tab: string
  /** For "users": how many, so the page can word it in the chosen language. */
  count?: number
}

/** The tab where each health check item is put right. */
const HEALTH_TAB: Record<string, string> = {
  database: 'health', disk: 'health', backup: 'security', offsite: 'security', printer: 'receipt', scale: 'scale',
  counters: 'counters', phones: 'counters', cashDay: 'health', shop: 'store',
}

/** What needs a look now: problems first, then warnings, then users who still have a temporary password. */
export function attentionItems(health: HealthItem[], users: AttentionUser[]): AttentionItem[] {
  const list: AttentionItem[] = []
  for (const status of ['bad', 'warn'] as const) {
    for (const item of health) {
      if (item.status !== status) continue
      list.push({ id: item.id, status, title: item.title, detail: item.fix ? `${item.detail} ${item.fix}` : item.detail, tab: HEALTH_TAB[item.id] ?? 'health' })
    }
  }
  const waiting = users.filter((user) => user.active && user.mustChangePassword).length
  if (waiting > 0) list.push({ id: 'users', status: 'warn', title: '', detail: '', tab: 'users', count: waiting })
  return list
}

export type SetupStepId = 'store' | 'printer' | 'staff' | 'backup' | 'upi'
export interface SetupStep { id: SetupStepId; done: boolean; optional: boolean; tab: string }

export interface SetupFacts {
  storeName?: string | null
  phone?: string | null
  address?: string | null
  printerName?: string | null
  upiId?: string | null
  /** A backup has been copied off this computer at least once. */
  backupCopied: boolean
  users: AttentionUser[]
}

/** The name a new shop starts with: it does not count as filled in. */
export const PLACEHOLDER_STORE_NAMES = ['', 'my store', 'supermarket', 'supermarket pos', 'store']

/** The steps of setting up a new shop, each done or not. The optional one never holds back "all done". */
export function setupSteps(facts: SetupFacts): SetupStep[] {
  const name = (facts.storeName ?? '').trim().toLowerCase()
  const filled = (value: string | null | undefined) => Boolean(value && value.trim())
  return [
    { id: 'store', done: !PLACEHOLDER_STORE_NAMES.includes(name) && (filled(facts.phone) || filled(facts.address)), optional: false, tab: 'store' },
    { id: 'printer', done: filled(facts.printerName), optional: false, tab: 'receipt' },
    // A cashier or manager who has signed in at least once: staff are not sharing the owner's login.
    { id: 'staff', done: facts.users.some((user) => user.active && user.role !== 'Admin' && Boolean(user.lastLoginAt)), optional: false, tab: 'users' },
    { id: 'backup', done: facts.backupCopied, optional: false, tab: 'security' },
    { id: 'upi', done: filled(facts.upiId), optional: true, tab: 'delivery' },
  ]
}

/** Done and total of the steps that must be done, and whether the list has served its purpose. */
export function setupProgress(steps: SetupStep[]): { done: number; total: number; complete: boolean } {
  const needed = steps.filter((step) => !step.optional)
  const done = needed.filter((step) => step.done).length
  return { done, total: needed.length, complete: done === needed.length }
}
