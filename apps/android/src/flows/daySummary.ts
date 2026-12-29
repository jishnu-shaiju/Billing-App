import { displayDay } from '@shop/core/reportDates'
import type { Vars } from '@shop/core/i18n'
import { daySummary, getSettings, type DaySummary } from '@shop/data'
import type { Shop } from '../platform/boot'
import { qty, rupees } from '../ui'

/*
 * The day in a short message the owner can send to a partner or to
 * themselves (WhatsApp, SMS). Plain text, in the screen language. Every
 * figure is the one the screens show; nothing is worked out here.
 */

type Say = (text: string, vars?: Vars) => string

export interface DaySummaryOptions {
  /** False leaves out the cash that should be in the drawer (staff who may not see it before the count). */
  showDrawer?: boolean
}

export function daySummaryText(summary: DaySummary, settings: { storeName: string }, t: Say, options: DaySummaryOptions = {}): string {
  const { sales, returns } = summary
  const known = ['cash', 'upi', 'card']
  const other = Object.entries(sales.byMethod).filter(([method]) => !known.includes(method)).reduce((sum, [, amount]) => sum + amount, 0)
  const lines: string[] = []
  if (settings.storeName.trim()) lines.push(settings.storeName.trim())
  lines.push(t('Summary of {date}', { date: displayDay(summary.day) }), '')
  lines.push(t('Bills: {count}', { count: sales.bills }))
  lines.push(t('Sales: {amount}', { amount: rupees(sales.total) }))
  lines.push([
    t('Cash: {amount}', { amount: rupees(sales.byMethod.cash ?? 0) }), t('UPI: {amount}', { amount: rupees(sales.byMethod.upi ?? 0) }), t('Card: {amount}', { amount: rupees(sales.byMethod.card ?? 0) }),
    t('Credit: {amount}', { amount: rupees(sales.credit) }),
  ].join(' · '))
  if (Math.round(other * 100) !== 0) lines.push(t('Other ways of paying: {amount}', { amount: rupees(other) }))
  lines.push(t('Returns: {amount} ({count})', { amount: rupees(returns.value), count: returns.count }))
  lines.push(t('Expenses: {amount}', { amount: rupees(summary.expenses) }))
  if (summary.drawer && options.showDrawer !== false) lines.push(t('Cash that should be in the drawer: {amount}', { amount: rupees(summary.drawer.expectedCash) }))
  lines.push(t('Customers owe in total: {amount} ({count} customers)', { amount: rupees(summary.customersOwe.amount), count: summary.customersOwe.customers }))
  lines.push(t('Low stock: {low} · Out of stock: {out}', { low: summary.stock.low, out: summary.stock.out }))
  if (summary.top.length > 0) {
    lines.push('', t('Sold most:'))
    summary.top.forEach((item, at) => lines.push(`${at + 1}. ${item.name} × ${qty(item.quantity)} — ${rupees(item.total)}`))
  }
  return lines.join('\n')
}

/** Opens the share sheet with today's summary. Returns the text that was shared. */
export async function shareDaySummary(shop: Shop, t: Say, options: DaySummaryOptions = {}): Promise<string> {
  const [summary, settings] = await Promise.all([daySummary(shop.ctx), getSettings(shop.ctx)])
  const text = daySummaryText(summary, settings, t, options)
  await shop.platform.files.shareText(t('Summary of {date}', { date: displayDay(summary.day) }), text)
  return text
}
