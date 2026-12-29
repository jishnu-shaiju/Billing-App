import { looseKey } from '@shop/core/productSearch'
import { logActivity } from './activity'
import { isSenior } from './bills'
import { bool, inTransaction, insertRow, ShopError, softDelete, text, updateRow, type Actor, type Ctx } from './context'
import type { SqlValue } from './driver'
import { fromPaise, toPaise } from './units'

/*
 * Customers and what they owe. There is no balance to change: every bill on
 * credit, payment, advance and write-off is a row in customer_ledger and the
 * balance is their sum. Above zero the customer owes the shop; below zero the
 * shop holds an advance.
 */

export interface Customer {
  id: string
  name: string
  phone: string | null
  email: string | null
  gstin: string | null
  address: string | null
  area: string | null
  city: string | null
  state: string | null
  pincode: string | null
  creditLimit: number
  creditDays: number
  payDay: number | null
  notes: string | null
  birthday: string | null
  anniversary: string | null
  active: boolean
  /** Sum of the customer's ledger rows: plus owes, minus advance. */
  balance: number
}

export interface CustomerInput {
  name: string
  phone?: string | null
  email?: string | null
  gstin?: string | null
  address?: string | null
  area?: string | null
  city?: string | null
  state?: string | null
  pincode?: string | null
  creditLimit?: number
  creditDays?: number
  payDay?: number | null
  notes?: string | null
  birthday?: string | null
  anniversary?: string | null
  /** What the customer already owed when added (minus for an advance); written as an opening ledger row. */
  openingBalance?: number
}

interface Row {
  id: string; name: string; phone: string | null; email: string | null; gstin: string | null; address: string | null; area: string | null; city: string | null; state: string | null; pincode: string | null
  credit_limit_paise: number; credit_days: number; pay_day: number | null; notes: string | null; birthday: string | null; anniversary: string | null; active: number; balance: number | null
}

const SELECT = `SELECT c.id, c.name, c.phone, c.email, c.gstin, c.address, c.area, c.city, c.state, c.pincode, c.credit_limit_paise, c.credit_days, c.pay_day, c.notes, c.birthday, c.anniversary, c.active, b.total AS balance
  FROM customers c LEFT JOIN customer_balances b ON b.customer_id = c.id`

const fromRow = (r: Row): Customer => ({
  id: r.id, name: r.name, phone: r.phone, email: r.email, gstin: r.gstin, address: r.address, area: r.area, city: r.city, state: r.state, pincode: r.pincode,
  creditLimit: fromPaise(r.credit_limit_paise), creditDays: r.credit_days, payDay: r.pay_day, notes: r.notes, birthday: r.birthday, anniversary: r.anniversary, active: r.active === 1, balance: fromPaise(r.balance ?? 0),
})

/** A phone number as digits only (a leading +91 or 0 dropped), or null. */
export function cleanPhone(value: unknown): string | null {
  let digits = String(value ?? '').replace(/\D/g, '')
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2)
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1)
  return digits === '' ? null : digits
}

function columns(input: Partial<CustomerInput>): Record<string, SqlValue | undefined> {
  const has = (key: keyof CustomerInput) => key in input
  const limit = Number(input.creditLimit ?? 0)
  if (has('creditLimit') && (!Number.isFinite(limit) || limit < 0)) throw new ShopError('The credit limit cannot be below zero.')
  const days = Math.floor(Number(input.creditDays ?? 0))
  if (has('creditDays') && (!Number.isFinite(days) || days < 0 || days > 365)) throw new ShopError('Days to pay must be between 0 and 365.')
  const payDay = input.payDay === null || input.payDay === undefined ? null : Math.floor(Number(input.payDay))
  if (payDay !== null && (!Number.isFinite(payDay) || payDay < 1 || payDay > 28)) throw new ShopError('The pay day must be between 1 and 28.')
  const phone = has('phone') ? cleanPhone(input.phone) : undefined
  if (phone && phone.length !== 10) throw new ShopError('A phone number has 10 digits.')
  return {
    name: has('name') ? String(input.name ?? '').trim() : undefined,
    phone,
    email: has('email') ? text(input.email) : undefined,
    gstin: has('gstin') ? text(input.gstin)?.toUpperCase() ?? null : undefined,
    address: has('address') ? text(input.address) : undefined,
    area: has('area') ? text(input.area) : undefined,
    city: has('city') ? text(input.city) : undefined,
    state: has('state') ? text(input.state) : undefined,
    pincode: has('pincode') ? text(input.pincode) : undefined,
    credit_limit_paise: has('creditLimit') ? toPaise(limit) : undefined,
    credit_days: has('creditDays') ? days : undefined,
    pay_day: has('payDay') ? payDay : undefined,
    notes: has('notes') ? text(input.notes) : undefined,
    birthday: has('birthday') ? text(input.birthday) : undefined,
    anniversary: has('anniversary') ? text(input.anniversary) : undefined,
  }
}

async function phoneTaken(ctx: Ctx, phone: string | null | undefined, exceptId?: string): Promise<string | null> {
  if (!phone) return null
  const other = await ctx.db.get<{ name: string }>('SELECT name FROM customers WHERE phone = ? AND deleted_at IS NULL AND id <> ?', [phone, exceptId ?? ''])
  return other?.name ?? null
}

export async function createCustomer(ctx: Ctx, actor: Actor, input: CustomerInput): Promise<string> {
  return inTransaction(ctx, async (tx) => {
    const values = columns(input)
    if (!values.name) throw new ShopError('Enter the customer\'s name.')
    const taken = await phoneTaken(tx, values.phone as string | null)
    if (taken) throw new ShopError('This phone number is already saved for {taken}.', { taken })
    const id = await insertRow(tx, 'customers', values)
    const opening = toPaise(Number(input.openingBalance ?? 0))
    if (!Number.isFinite(opening)) throw new ShopError('Enter the amount as a number.')
    if (opening !== 0) await addLedgerRow(tx, actor, { customerId: id, amount: fromPaise(opening), kind: 'opening' })
    await logActivity(tx, actor, 'customer:create', { id, name: values.name, phone: values.phone ?? null, openingBalance: fromPaise(opening) })
    return id
  })
}

export async function updateCustomer(ctx: Ctx, actor: Actor, id: string, changes: Partial<Omit<CustomerInput, 'openingBalance'>> & { active?: boolean }): Promise<void> {
  await inTransaction(ctx, async (tx) => {
    const before = await getCustomer(tx, id)
    if (!before) throw new ShopError('This customer no longer exists.')
    const values = columns(changes)
    if ('name' in changes && !values.name) throw new ShopError('Enter the customer\'s name.')
    const taken = await phoneTaken(tx, values.phone as string | null | undefined, id)
    if (taken) throw new ShopError('This phone number is already saved for {taken}.', { taken })
    if (changes.active !== undefined) values.active = bool(changes.active)
    await updateRow(tx, 'customers', id, values)
    const important = values.credit_limit_paise !== undefined && values.credit_limit_paise !== toPaise(before.creditLimit)
    await logActivity(tx, actor, 'customer:update', { id, name: before.name, changes }, important)
  })
}

/** Removes a customer from the lists. Refused while money is owed either way. */
export async function deleteCustomer(ctx: Ctx, actor: Actor, id: string): Promise<void> {
  await inTransaction(ctx, async (tx) => {
    const customer = await getCustomer(tx, id)
    if (!customer) throw new ShopError('This customer no longer exists.')
    if (toPaise(customer.balance) > 0) throw new ShopError('{name} still owes money. Collect or write it off first.', { name: customer.name })
    if (toPaise(customer.balance) < 0) throw new ShopError('{name} has an advance with the shop. Pay it back or use it first.', { name: customer.name })
    await softDelete(tx, 'customers', id)
    await logActivity(tx, actor, 'customer:delete', { id, name: customer.name }, true)
  })
}

export async function getCustomer(ctx: Ctx, id: string): Promise<Customer | null> {
  const row = await ctx.db.get<Row>(`${SELECT} WHERE c.id = ? AND c.deleted_at IS NULL`, [id])
  return row ? fromRow(row) : null
}

export interface CustomerQuery {
  /** Part of a name, phone number or area. */
  search?: string
  /** Only customers who owe money. */
  owing?: boolean
  includeInactive?: boolean
  sort?: 'name' | 'owes'
  limit?: number
  offset?: number
}

export async function listCustomers(ctx: Ctx, query: CustomerQuery = {}): Promise<Customer[]> {
  const where = ['c.deleted_at IS NULL']
  const params: SqlValue[] = []
  if (!query.includeInactive) where.push('c.active = 1')
  if (query.owing) where.push('b.total > 0')
  const search = String(query.search ?? '').trim()
  if (search) {
    const digits = search.replace(/\D/g, '')
    const like = `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
    const parts = ["c.name LIKE ? ESCAPE '\\'", "c.area LIKE ? ESCAPE '\\'"]
    params.push(like, like)
    if (digits.length >= 3) { parts.push('c.phone LIKE ?'); params.push(`%${digits}%`) }
    where.push(`(${parts.join(' OR ')})`)
  }
  const order = query.sort === 'owes' ? 'b.total DESC, c.name' : 'c.name'
  params.push(Math.min(Math.max(query.limit ?? 50, 1), 500), Math.max(query.offset ?? 0, 0))
  const rows = await ctx.db.all<Row>(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ? OFFSET ?`, params)
  return rows.map(fromRow)
}

/** How many customers, how many owe, and how much in all. */
export async function customerTotals(ctx: Ctx): Promise<{ customers: number; owing: number; owed: number; advances: number }> {
  const row = await ctx.db.get<{ customers: number; owing: number; owed: number | null; advances: number | null }>(
    `SELECT COUNT(*) AS customers, SUM(CASE WHEN b.total > 0 THEN 1 ELSE 0 END) AS owing, SUM(CASE WHEN b.total > 0 THEN b.total ELSE 0 END) AS owed, SUM(CASE WHEN b.total < 0 THEN -b.total ELSE 0 END) AS advances
     FROM customers c LEFT JOIN customer_balances b ON b.customer_id = c.id WHERE c.deleted_at IS NULL`,
  )
  return { customers: row?.customers ?? 0, owing: row?.owing ?? 0, owed: fromPaise(row?.owed ?? 0), advances: fromPaise(row?.advances ?? 0) }
}

export async function customerBalance(ctx: Ctx, customerId: string): Promise<number> {
  const row = await ctx.db.get<{ total: number }>('SELECT total FROM customer_balances WHERE customer_id = ?', [customerId])
  return fromPaise(row?.total ?? 0)
}

// The ledger ---------------------------------------------------------------------

export const CUSTOMER_LEDGER_KINDS = ['opening', 'credit_sale', 'payment', 'advance', 'advance_used', 'refund', 'return', 'cancel', 'write_off', 'write_off_undone'] as const
export type CustomerLedgerKind = (typeof CUSTOMER_LEDGER_KINDS)[number]

export interface LedgerRowInput {
  customerId: string
  /** Plus: the customer owes more. Minus: the customer paid or was let off. */
  amount: number
  kind: CustomerLedgerKind
  invoiceId?: string | null
  method?: string | null
  reference?: string | null
  note?: string | null
  cashSessionId?: string | null
}

/** One ledger row, as part of a larger change. Does not write to the activity log. */
export async function addLedgerRow(ctx: Ctx, actor: Actor | null, input: LedgerRowInput): Promise<string> {
  const paise = toPaise(input.amount)
  if (!Number.isFinite(paise) || paise === 0) throw new ShopError('The amount cannot be zero.')
  return insertRow(ctx, 'customer_ledger', {
    customer_id: input.customerId, amount_paise: paise, kind: input.kind, invoice_id: input.invoiceId ?? null, method: text(input.method), reference: text(input.reference), note: text(input.note),
    cash_session_id: input.cashSessionId ?? null, user_id: actor?.id ?? null, at: ctx.now().toISOString(),
  })
}

export const RECEIPT_METHODS = ['cash', 'upi', 'card', 'cheque'] as const

export interface PaymentInput {
  amount: number
  method: string
  reference?: string | null
  note?: string | null
}

export interface PaymentResult {
  id: string
  /** Part that paid off what was owed. */
  toDues: number
  /** Part kept as an advance (the customer paid more than was owed). */
  toAdvance: number
  /** Balance afterwards: plus owes, minus advance. */
  balance: number
}

async function openSessionId(ctx: Ctx): Promise<string | null> {
  const row = await ctx.db.get<{ id: string }>("SELECT id FROM cash_sessions WHERE device_id = ? AND status = 'open' AND deleted_at IS NULL", [ctx.device.id])
  return row?.id ?? null
}

/**
 * Money received from a customer, not against one bill: it pays the oldest
 * bill first (see customerOpenBills). Anything above what is owed stays as an
 * advance for later bills.
 */
export async function receivePayment(ctx: Ctx, actor: Actor, customerId: string, input: PaymentInput): Promise<PaymentResult> {
  return inTransaction(ctx, async (tx) => {
    const customer = await getCustomer(tx, customerId)
    if (!customer) throw new ShopError('This customer no longer exists.')
    const paise = toPaise(Number(input.amount))
    if (!Number.isFinite(paise) || paise <= 0) throw new ShopError('Enter the amount received.')
    if (!(RECEIPT_METHODS as readonly string[]).includes(input.method)) throw new ShopError('Choose how it was paid.')
    const owes = Math.max(toPaise(customer.balance), 0)
    const toDues = Math.min(paise, owes)
    const id = await addLedgerRow(tx, actor, { customerId, amount: -fromPaise(paise), kind: 'payment', method: input.method, reference: input.reference, note: input.note, cashSessionId: await openSessionId(tx) })
    const balance = await customerBalance(tx, customerId)
    await logActivity(tx, actor, 'customer:payment', { customerId, name: customer.name, amount: fromPaise(paise), method: input.method, balance })
    return { id, toDues: fromPaise(toDues), toAdvance: fromPaise(paise - toDues), balance }
  })
}

/** An advance paid back to the customer in cash. */
export async function refundAdvance(ctx: Ctx, actor: Actor, customerId: string, amount: number, note?: string): Promise<number> {
  return inTransaction(ctx, async (tx) => {
    const customer = await getCustomer(tx, customerId)
    if (!customer) throw new ShopError('This customer no longer exists.')
    const paise = toPaise(Number(amount))
    const advance = Math.max(-toPaise(customer.balance), 0)
    if (!Number.isFinite(paise) || paise <= 0) throw new ShopError('Enter the amount to pay back.')
    if (paise > advance) throw new ShopError('{name} has only ₹{advance} as advance.', { name: customer.name, advance: fromPaise(advance).toFixed(2) })
    await addLedgerRow(tx, actor, { customerId, amount: fromPaise(paise), kind: 'refund', method: 'cash', note, cashSessionId: await openSessionId(tx) })
    await logActivity(tx, actor, 'customer:refund', { customerId, name: customer.name, amount: fromPaise(paise) }, true)
    return customerBalance(tx, customerId)
  })
}

/** Money that will never be collected, taken off what the customer owes. */
export async function writeOffDues(ctx: Ctx, actor: Actor, customerId: string, amount: number, reason: string): Promise<number> {
  return inTransaction(ctx, async (tx) => {
    const customer = await getCustomer(tx, customerId)
    if (!customer) throw new ShopError('This customer no longer exists.')
    const paise = toPaise(Number(amount))
    if (!Number.isFinite(paise) || paise <= 0) throw new ShopError('Enter the amount to write off.')
    if (paise > Math.max(toPaise(customer.balance), 0)) throw new ShopError('{name} owes only ₹{balance}.', { name: customer.name, balance: Math.max(customer.balance, 0).toFixed(2) })
    if (!text(reason)) throw new ShopError('Write the reason.')
    if (!(await isSenior(tx, actor.id))) throw new ShopError('Only a Manager or the owner can write off dues.')
    await addLedgerRow(tx, actor, { customerId, amount: -fromPaise(paise), kind: 'write_off', note: reason })
    await logActivity(tx, actor, 'customer:write_off', { customerId, name: customer.name, amount: fromPaise(paise), reason }, true)
    return customerBalance(tx, customerId)
  })
}

export interface CustomerLedgerEntry {
  id: string
  at: string
  kind: string
  /** Plus: owes more. Minus: paid. */
  amount: number
  invoiceId: string | null
  invoiceNumber: string | null
  method: string | null
  reference: string | null
  note: string | null
  /** Balance after this row. */
  balance: number
}

/** The customer's account, newest first, each row with the balance after it. */
export async function customerLedger(ctx: Ctx, customerId: string, limit = 100, offset = 0): Promise<CustomerLedgerEntry[]> {
  const rows = await ctx.db.all<{ id: string; at: string; kind: string; amount_paise: number; invoice_id: string | null; number: string | null; method: string | null; reference: string | null; note: string | null; running: number }>(
    `SELECT * FROM (
       SELECT l.id, l.at, l.kind, l.amount_paise, l.invoice_id, i.number, l.method, l.reference, l.note,
              SUM(l.amount_paise) OVER (ORDER BY l.at, l.id ROWS UNBOUNDED PRECEDING) AS running
       FROM customer_ledger l LEFT JOIN invoices i ON i.id = l.invoice_id
       WHERE l.customer_id = ? AND l.deleted_at IS NULL
     ) ORDER BY at DESC, id DESC LIMIT ? OFFSET ?`,
    [customerId, Math.min(Math.max(limit, 1), 500), Math.max(offset, 0)],
  )
  return rows.map((r) => ({ id: r.id, at: r.at, kind: r.kind, amount: fromPaise(r.amount_paise), invoiceId: r.invoice_id, invoiceNumber: r.number, method: r.method, reference: r.reference, note: r.note, balance: fromPaise(r.running) }))
}

export interface OpenBill {
  /** Null for the opening balance. */
  invoiceId: string | null
  number: string | null
  date: string
  /** What went on the account when the bill was made. */
  credit: number
  /** What is still unpaid of it, after payments went to the oldest first. */
  due: number
}

/**
 * The bills a customer still owes on. Everything the customer paid, returned
 * or was let off is set against the oldest debt first; what remains is listed
 * oldest first.
 */
export async function customerOpenBills(ctx: Ctx, customerId: string): Promise<OpenBill[]> {
  const rows = await ctx.db.all<{ amount_paise: number; kind: string; invoice_id: string | null; number: string | null; at: string }>(
    `SELECT l.amount_paise, l.kind, l.invoice_id, i.number, l.at FROM customer_ledger l LEFT JOIN invoices i ON i.id = l.invoice_id
     WHERE l.customer_id = ? AND l.deleted_at IS NULL ORDER BY l.at, l.id`,
    [customerId],
  )
  let paid = 0
  const debts: Array<{ invoiceId: string | null; number: string | null; date: string; credit: number }> = []
  for (const row of rows) {
    // A plus payment row is a payment taken back, and an undone write-off puts the old debt back: neither is a new debt of today.
    if (row.amount_paise > 0 && (row.kind === 'payment' || row.kind === 'write_off_undone')) paid -= row.amount_paise
    else if (row.amount_paise > 0) debts.push({ invoiceId: row.invoice_id, number: row.number, date: row.at, credit: row.amount_paise })
    else paid += -row.amount_paise
  }
  const open: OpenBill[] = []
  for (const debt of debts) {
    const used = Math.min(paid, debt.credit)
    paid -= used
    if (debt.credit - used > 0) open.push({ invoiceId: debt.invoiceId, number: debt.number, date: debt.date, credit: fromPaise(debt.credit), due: fromPaise(debt.credit - used) })
  }
  return open
}

/** The loose spelling of a customer's name, for matching what is typed. */
export const customerKey = (name: string): string => looseKey(name)
