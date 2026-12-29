import { gstinError, normalizeGstin } from '@shop/core/gstin'
import { supplierDue, type DueState } from '@shop/core/supplierDue'
import { logActivity } from './activity'
import { isSenior, localDay, openCashSessionId } from './bills'
import { bool, inTransaction, insertRow, ShopError, softDelete, text, updateRow, type Actor, type Ctx } from './context'
import type { SqlValue } from './driver'
import { fromPaise, toPaise } from './units'

/*
 * Suppliers and what the shop owes them. There is no balance to change:
 * every purchase, payment and return of goods is a row in supplier_ledger and
 * the balance is their sum. Above zero the shop owes the supplier; below zero
 * the supplier owes the shop (goods went back after the bill was paid).
 */

export interface Supplier {
  id: string
  name: string
  contactPerson: string | null
  phone: string | null
  email: string | null
  address: string | null
  gstin: string | null
  /** Days the supplier gives to pay a bill; 0 when nothing was agreed. */
  paymentDays: number
  active: boolean
  /** Sum of the supplier's ledger rows: plus the shop owes, minus the supplier owes the shop. */
  balance: number
}

export interface SupplierInput {
  name: string
  contactPerson?: string | null
  phone?: string | null
  email?: string | null
  address?: string | null
  gstin?: string | null
  paymentDays?: number
  /** What the shop already owed when the supplier was added; written as an opening ledger row. */
  openingBalance?: number
}

interface Row {
  id: string; name: string; contact_person: string | null; phone: string | null; email: string | null; address: string | null; gstin: string | null; payment_days: number; active: number; balance: number | null
}

const SELECT = `SELECT s.id, s.name, s.contact_person, s.phone, s.email, s.address, s.gstin, s.payment_days, s.active, b.total AS balance
  FROM suppliers s LEFT JOIN supplier_balances b ON b.supplier_id = s.id`

const fromRow = (r: Row): Supplier => ({
  id: r.id, name: r.name, contactPerson: r.contact_person, phone: r.phone, email: r.email, address: r.address, gstin: r.gstin, paymentDays: r.payment_days, active: r.active === 1, balance: fromPaise(r.balance ?? 0),
})

const money = (paise: number) => fromPaise(paise).toFixed(2)

function columns(input: Partial<SupplierInput>): Record<string, SqlValue | undefined> {
  const has = (key: keyof SupplierInput) => key in input
  const days = Math.floor(Number(input.paymentDays ?? 0))
  if (has('paymentDays') && (!Number.isFinite(days) || days < 0 || days > 365)) throw new ShopError('Days to pay must be between 0 and 365.')
  // A supplier may have an office or toll-free number, so the phone is kept as written: digits, spaces, + - ( ).
  const phone = has('phone') ? text(input.phone) : undefined
  if (phone && (!/^[0-9+\-() ]{3,20}$/.test(phone) || !/\d{3}/.test(phone.replace(/\D/g, '')))) throw new ShopError('The phone number can have only digits, spaces and + - ( ).')
  const gstin = has('gstin') ? normalizeGstin(input.gstin) || null : undefined
  if (gstin && gstinError(gstin)) throw new ShopError("The GST number is not right. Check it against the supplier's bill.")
  return {
    name: has('name') ? String(input.name ?? '').trim() : undefined,
    contact_person: has('contactPerson') ? text(input.contactPerson) : undefined,
    phone,
    email: has('email') ? text(input.email) : undefined,
    address: has('address') ? text(input.address) : undefined,
    gstin,
    payment_days: has('paymentDays') ? days : undefined,
  }
}

async function nameTaken(ctx: Ctx, name: string, exceptId = ''): Promise<boolean> {
  return !!(await ctx.db.get('SELECT 1 AS yes FROM suppliers WHERE name = ? AND deleted_at IS NULL AND id <> ?', [name, exceptId]))
}

export async function createSupplier(ctx: Ctx, actor: Actor, input: SupplierInput): Promise<string> {
  return inTransaction(ctx, async (tx) => {
    const values = columns(input)
    const name = values.name as string | undefined
    if (!name) throw new ShopError("Enter the supplier's name.")
    if (await nameTaken(tx, name)) throw new ShopError('A supplier named {name} is already saved.', { name })
    const opening = toPaise(Number(input.openingBalance ?? 0))
    if (!Number.isFinite(opening)) throw new ShopError('Enter the amount as a number.')
    if (opening < 0) throw new ShopError('The amount already owed cannot be below zero.')
    const id = await insertRow(tx, 'suppliers', values)
    if (opening !== 0) await addSupplierLedgerRow(tx, actor, { supplierId: id, amount: fromPaise(opening), kind: 'opening' })
    await logActivity(tx, actor, 'supplier:create', { id, name, openingBalance: fromPaise(opening) })
    return id
  })
}

export async function updateSupplier(ctx: Ctx, actor: Actor, id: string, changes: Partial<Omit<SupplierInput, 'openingBalance'>> & { active?: boolean }): Promise<void> {
  await inTransaction(ctx, async (tx) => {
    const before = await getSupplier(tx, id)
    if (!before) throw new ShopError('This supplier no longer exists.')
    const values = columns(changes)
    if ('name' in changes) {
      const name = values.name as string
      if (!name) throw new ShopError("Enter the supplier's name.")
      if (await nameTaken(tx, name, id)) throw new ShopError('A supplier named {name} is already saved.', { name })
    }
    if (changes.active !== undefined) values.active = bool(changes.active)
    await updateRow(tx, 'suppliers', id, values)
    await logActivity(tx, actor, 'supplier:update', { id, name: before.name, changes })
  })
}

/** Removes a supplier from the lists. Refused while money is owed either way; their purchases stay. */
export async function deleteSupplier(ctx: Ctx, actor: Actor, id: string): Promise<void> {
  await inTransaction(ctx, async (tx) => {
    const supplier = await getSupplier(tx, id)
    if (!supplier) throw new ShopError('This supplier no longer exists.')
    if (toPaise(supplier.balance) > 0) throw new ShopError('The shop still owes {name} ₹{amount}. Pay it first.', { name: supplier.name, amount: supplier.balance.toFixed(2) })
    if (toPaise(supplier.balance) < 0) throw new ShopError('{name} still owes the shop ₹{amount}. Settle it first.', { name: supplier.name, amount: (-supplier.balance).toFixed(2) })
    await softDelete(tx, 'suppliers', id)
    await logActivity(tx, actor, 'supplier:delete', { id, name: supplier.name }, true)
  })
}

export async function getSupplier(ctx: Ctx, id: string): Promise<Supplier | null> {
  const row = await ctx.db.get<Row>(`${SELECT} WHERE s.id = ? AND s.deleted_at IS NULL`, [id])
  return row ? fromRow(row) : null
}

export interface SupplierQuery {
  /** Part of a name, contact person, phone number or GST number. */
  search?: string
  /** Only suppliers the shop owes money. */
  owing?: boolean
  includeInactive?: boolean
  sort?: 'name' | 'owed'
  limit?: number
  offset?: number
}

export async function listSuppliers(ctx: Ctx, query: SupplierQuery = {}): Promise<Supplier[]> {
  const where = ['s.deleted_at IS NULL']
  const params: SqlValue[] = []
  if (!query.includeInactive) where.push('s.active = 1')
  if (query.owing) where.push('b.total > 0')
  const search = String(query.search ?? '').trim()
  if (search) {
    const like = `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
    where.push("(s.name LIKE ? ESCAPE '\\' OR s.contact_person LIKE ? ESCAPE '\\' OR s.phone LIKE ? ESCAPE '\\' OR s.gstin LIKE ? ESCAPE '\\')")
    params.push(like, like, like, like)
  }
  const order = query.sort === 'owed' ? 'b.total DESC, s.name' : 's.name'
  params.push(Math.min(Math.max(query.limit ?? 50, 1), 500), Math.max(query.offset ?? 0, 0))
  const rows = await ctx.db.all<Row>(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ? OFFSET ?`, params)
  return rows.map(fromRow)
}

export async function supplierBalance(ctx: Ctx, supplierId: string): Promise<number> {
  const row = await ctx.db.get<{ total: number }>('SELECT total FROM supplier_balances WHERE supplier_id = ?', [supplierId])
  return fromPaise(row?.total ?? 0)
}

// The ledger ---------------------------------------------------------------------

export const SUPPLIER_LEDGER_KINDS = ['opening', 'purchase', 'payment', 'return'] as const
export type SupplierLedgerKind = (typeof SUPPLIER_LEDGER_KINDS)[number]

export interface SupplierLedgerRowInput {
  supplierId: string
  /** Plus: the shop owes more. Minus: the shop paid or sent goods back. */
  amount: number
  kind: SupplierLedgerKind
  purchaseId?: string | null
  method?: string | null
  reference?: string | null
  note?: string | null
}

/** One ledger row, as part of a larger change. Does not write to the activity log. */
export async function addSupplierLedgerRow(ctx: Ctx, actor: Actor | null, input: SupplierLedgerRowInput): Promise<string> {
  const paise = toPaise(input.amount)
  if (!Number.isFinite(paise) || paise === 0) throw new ShopError('The amount cannot be zero.')
  return insertRow(ctx, 'supplier_ledger', {
    supplier_id: input.supplierId, amount_paise: paise, kind: input.kind, purchase_id: input.purchaseId ?? null, method: text(input.method), reference: text(input.reference), note: text(input.note),
    user_id: actor?.id ?? null, at: ctx.now().toISOString(),
  })
}

/** How a supplier can be paid. 'bank' is a bank transfer (NEFT, IMPS). */
export const SUPPLIER_PAYMENT_METHODS = ['cash', 'upi', 'bank', 'cheque', 'card'] as const
export type SupplierPaymentMethod = (typeof SUPPLIER_PAYMENT_METHODS)[number]
export const isSupplierPaymentMethod = (value: unknown): value is SupplierPaymentMethod => (SUPPLIER_PAYMENT_METHODS as readonly unknown[]).includes(value)

export interface SupplierMoneyInput {
  supplierId: string
  /** Plus: money that left the shop. Minus: money that came back. */
  amount: number
  method: string
  kind?: SupplierLedgerKind
  purchaseId?: string | null
  reference?: string | null
  note?: string | null
  /** The earlier payment this row takes back. */
  reversesId?: string | null
}

/**
 * Money to (or back from) a supplier, as part of a larger change: the ledger
 * row and the supplier_payments row that the cash register reads. Cash carries
 * the register session open on this phone.
 */
export async function addSupplierMoney(ctx: Ctx, actor: Actor | null, input: SupplierMoneyInput): Promise<{ id: string; ledgerId: string }> {
  // Money paid makes what the shop owes smaller, so the ledger row has the opposite sign.
  const ledgerId = await addSupplierLedgerRow(ctx, actor, { supplierId: input.supplierId, amount: -input.amount, kind: input.kind ?? 'payment', purchaseId: input.purchaseId, method: input.method, reference: input.reference, note: input.note })
  const id = await insertRow(ctx, 'supplier_payments', {
    supplier_id: input.supplierId, ledger_id: ledgerId, purchase_id: input.purchaseId ?? null, amount_paise: toPaise(input.amount), method: input.method, reference: text(input.reference), note: text(input.note),
    cash_session_id: input.method === 'cash' ? await openCashSessionId(ctx) : null, reverses_id: input.reversesId ?? null, user_id: actor?.id ?? null, at: ctx.now().toISOString(),
  })
  return { id, ledgerId }
}

export interface SupplierPaymentInput {
  amount: number
  method: string
  /** UPI or bank reference, cheque number. */
  reference?: string | null
  note?: string | null
}

export interface SupplierPaymentResult {
  id: string
  /** What the shop owes afterwards. */
  balance: number
}

/**
 * Money paid to a supplier, not with one purchase: it settles the oldest bill
 * first (see supplierOpenPurchases). Paying more than is owed is refused, as
 * in the old application: it is almost always a typing mistake.
 */
export async function paySupplier(ctx: Ctx, actor: Actor, supplierId: string, input: SupplierPaymentInput): Promise<SupplierPaymentResult> {
  return inTransaction(ctx, async (tx) => {
    const supplier = await getSupplier(tx, supplierId)
    if (!supplier) throw new ShopError('This supplier no longer exists.')
    const paise = toPaise(Number(input.amount))
    if (!Number.isFinite(paise) || paise <= 0) throw new ShopError('Enter the amount paid.')
    if (!isSupplierPaymentMethod(input.method)) throw new ShopError('Choose how it was paid.')
    const owed = Math.max(toPaise(supplier.balance), 0)
    if (paise > owed) throw new ShopError('₹{amount} is more than the shop owes {name} (₹{owed}).', { amount: money(paise), name: supplier.name, owed: money(owed) })
    const { id } = await addSupplierMoney(tx, actor, { supplierId, amount: fromPaise(paise), method: input.method, reference: input.reference, note: input.note })
    const balance = await supplierBalance(tx, supplierId)
    await logActivity(tx, actor, 'supplier:payment', { supplierId, name: supplier.name, amount: fromPaise(paise), method: input.method, balance }, true)
    return { id, balance }
  })
}

/**
 * Takes back a payment entered by mistake (Manager or Admin). Nothing is
 * removed: a second row with the opposite amount is added. A payment made with
 * a purchase goes with that purchase instead.
 */
export async function cancelSupplierPayment(ctx: Ctx, actor: Actor, paymentId: string, reason: string): Promise<number> {
  return inTransaction(ctx, async (tx) => {
    const payment = await tx.db.get<{ id: string; supplier_id: string; purchase_id: string | null; amount_paise: number; method: string; reference: string | null; reverses_id: string | null }>(
      'SELECT id, supplier_id, purchase_id, amount_paise, method, reference, reverses_id FROM supplier_payments WHERE id = ? AND deleted_at IS NULL', [paymentId])
    if (!payment || payment.reverses_id || payment.amount_paise <= 0) throw new ShopError('This payment no longer exists.')
    if (payment.purchase_id) throw new ShopError('This payment was made with a purchase. Cancel the purchase instead.')
    if (await tx.db.get('SELECT 1 AS yes FROM supplier_payments WHERE reverses_id = ? AND deleted_at IS NULL', [paymentId])) throw new ShopError('This payment is already cancelled.')
    if (!text(reason)) throw new ShopError('Write the reason.')
    if (!(await isSenior(tx, actor.id))) throw new ShopError('Only a Manager or the owner can cancel a payment to a supplier.')
    await addSupplierMoney(tx, actor, { supplierId: payment.supplier_id, amount: -fromPaise(payment.amount_paise), method: payment.method, reference: payment.reference, note: `Cancelled: ${reason.trim()}`, reversesId: paymentId })
    const balance = await supplierBalance(tx, payment.supplier_id)
    await logActivity(tx, actor, 'supplier:payment_cancel', { supplierId: payment.supplier_id, paymentId, amount: fromPaise(payment.amount_paise), method: payment.method, reason: reason.trim(), balance }, true)
    return balance
  })
}

export interface SupplierPayment {
  id: string
  supplierId: string
  supplierName: string
  /** Plus: paid to the supplier. Minus: money that came back. */
  amount: number
  method: string
  reference: string | null
  note: string | null
  purchaseId: string | null
  /** The supplier's bill number, when paid with a purchase. */
  billNumber: string | null
  cashSessionId: string | null
  /** True when the payment was later taken back. */
  cancelled: boolean
  /** Set on the row that takes an earlier payment back. */
  reversesId: string | null
  at: string
}

export interface SupplierPaymentQuery {
  supplierId?: string
  /** Local days, YYYY-MM-DD, both included. */
  from?: string
  to?: string
  limit?: number
  offset?: number
}

const dayStart = (day: string): string => new Date(`${day}T00:00:00`).toISOString()
const dayEnd = (day: string): string => { const d = new Date(`${day}T00:00:00`); d.setDate(d.getDate() + 1); return d.toISOString() }

/** Money paid to suppliers (and taken back), newest first. */
export async function listSupplierPayments(ctx: Ctx, query: SupplierPaymentQuery = {}): Promise<SupplierPayment[]> {
  const where = ['p.deleted_at IS NULL']
  const params: SqlValue[] = []
  if (query.supplierId) { where.push('p.supplier_id = ?'); params.push(query.supplierId) }
  if (query.from) { where.push('p.at >= ?'); params.push(dayStart(query.from)) }
  if (query.to) { where.push('p.at < ?'); params.push(dayEnd(query.to)) }
  params.push(Math.min(Math.max(query.limit ?? 100, 1), 500), Math.max(query.offset ?? 0, 0))
  const rows = await ctx.db.all<{ id: string; supplier_id: string; supplier_name: string; amount_paise: number; method: string; reference: string | null; note: string | null; purchase_id: string | null; bill_no: string | null; cash_session_id: string | null; reverses_id: string | null; cancelled: number; at: string }>(
    `SELECT p.id, p.supplier_id, s.name AS supplier_name, p.amount_paise, p.method, p.reference, p.note, p.purchase_id, pu.supplier_bill_no AS bill_no, p.cash_session_id, p.reverses_id,
            EXISTS (SELECT 1 FROM supplier_payments r WHERE r.reverses_id = p.id AND r.deleted_at IS NULL) AS cancelled, p.at
     FROM supplier_payments p JOIN suppliers s ON s.id = p.supplier_id LEFT JOIN purchases pu ON pu.id = p.purchase_id
     WHERE ${where.join(' AND ')} ORDER BY p.at DESC, p.id DESC LIMIT ? OFFSET ?`,
    params,
  )
  return rows.map((r) => ({
    id: r.id, supplierId: r.supplier_id, supplierName: r.supplier_name, amount: fromPaise(r.amount_paise), method: r.method, reference: r.reference, note: r.note, purchaseId: r.purchase_id, billNumber: r.bill_no,
    cashSessionId: r.cash_session_id, cancelled: r.cancelled === 1, reversesId: r.reverses_id, at: r.at,
  }))
}

export interface SupplierLedgerEntry {
  id: string
  at: string
  kind: string
  /** Plus: the shop owes more. Minus: paid or goods sent back. */
  amount: number
  purchaseId: string | null
  /** The supplier's bill number of the purchase the row belongs to. */
  billNumber: string | null
  method: string | null
  reference: string | null
  note: string | null
  /** The supplier_payments row of this money, when the row is money; it is what cancelSupplierPayment takes. */
  paymentId: string | null
  /** True when that payment was later taken back. */
  paymentCancelled: boolean
  /** What the shop owed after this row. */
  balance: number
}

/** The supplier's account, newest first, each row with the balance after it. */
export async function supplierLedger(ctx: Ctx, supplierId: string, limit = 100, offset = 0): Promise<SupplierLedgerEntry[]> {
  const rows = await ctx.db.all<{ id: string; at: string; kind: string; amount_paise: number; purchase_id: string | null; bill_no: string | null; method: string | null; reference: string | null; note: string | null; payment_id: string | null; payment_cancelled: number; running: number }>(
    `SELECT * FROM (
       SELECT l.id, l.at, l.kind, l.amount_paise, l.purchase_id, pu.supplier_bill_no AS bill_no, l.method, l.reference, l.note,
              (SELECT sp.id FROM supplier_payments sp WHERE sp.ledger_id = l.id AND sp.deleted_at IS NULL) AS payment_id,
              EXISTS (SELECT 1 FROM supplier_payments sp JOIN supplier_payments back ON back.reverses_id = sp.id AND back.deleted_at IS NULL WHERE sp.ledger_id = l.id AND sp.deleted_at IS NULL) AS payment_cancelled,
              SUM(l.amount_paise) OVER (ORDER BY l.at, l.id ROWS UNBOUNDED PRECEDING) AS running
       FROM supplier_ledger l LEFT JOIN purchases pu ON pu.id = l.purchase_id
       WHERE l.supplier_id = ? AND l.deleted_at IS NULL
     ) ORDER BY at DESC, id DESC LIMIT ? OFFSET ?`,
    [supplierId, Math.min(Math.max(limit, 1), 500), Math.max(offset, 0)],
  )
  return rows.map((r) => ({ id: r.id, at: r.at, kind: r.kind, amount: fromPaise(r.amount_paise), purchaseId: r.purchase_id, billNumber: r.bill_no, method: r.method, reference: r.reference, note: r.note, paymentId: r.payment_id, paymentCancelled: r.payment_cancelled === 1, balance: fromPaise(r.running) }))
}

export interface OpenPurchase {
  /** Null for the opening balance. */
  purchaseId: string | null
  billNumber: string | null
  /** The day the goods came (YYYY-MM-DD); for the opening balance, the day it was written. */
  date: string
  /** What the bill came to. */
  amount: number
  /** What is still unpaid of it, after payments went to the oldest first. */
  due: number
}

interface DebtRow { supplier_id: string; amount_paise: number; kind: string; purchase_id: string | null; bill_no: string | null; received_date: string | null; at: string }

/** Everything paid, returned or taken back is set against the oldest debt first; what remains is listed oldest first. */
interface OpenDebt { purchaseId: string | null; billNumber: string | null; date: string; opening: boolean; amount: number; due: number }
function openOf(rows: DebtRow[]): OpenDebt[] {
  let paid = 0
  const debts: Array<Omit<OpenDebt, 'due'>> = []
  for (const row of rows) {
    if (row.amount_paise > 0 && (row.kind === 'opening' || row.kind === 'purchase')) debts.push({ purchaseId: row.purchase_id, billNumber: row.bill_no, date: row.received_date ?? localDay(new Date(row.at)), opening: row.kind === 'opening', amount: row.amount_paise })
    else paid -= row.amount_paise
  }
  paid = Math.max(paid, 0)
  const open: OpenDebt[] = []
  for (const debt of debts) {
    const used = Math.min(paid, debt.amount)
    paid -= used
    if (debt.amount - used > 0) open.push({ ...debt, due: debt.amount - used })
  }
  return open
}

// The rows of a cancelled purchase (the bill, what was paid with it, and the rows that took both back) come to nothing and are left out, so a cancelled bill is never listed as unpaid.
const DEBT_ROWS = `SELECT l.supplier_id, l.amount_paise, l.kind, l.purchase_id, pu.supplier_bill_no AS bill_no, pu.received_date, l.at
  FROM supplier_ledger l LEFT JOIN purchases pu ON pu.id = l.purchase_id
  WHERE l.deleted_at IS NULL AND (pu.id IS NULL OR pu.status <> 'cancelled')`

/** The supplier's bills the shop has not fully paid, oldest first. */
export async function supplierOpenPurchases(ctx: Ctx, supplierId: string): Promise<OpenPurchase[]> {
  const rows = await ctx.db.all<DebtRow>(`${DEBT_ROWS} AND l.supplier_id = ? ORDER BY l.at, l.id`, [supplierId])
  return openOf(rows).map((o) => ({ purchaseId: o.purchaseId, billNumber: o.billNumber, date: o.date, amount: fromPaise(o.amount), due: fromPaise(o.due) }))
}

export interface SupplierDueRow {
  supplierId: string
  name: string
  phone: string | null
  /** What the shop owes. */
  balance: number
  paymentDays: number
  /** The day of the oldest unpaid bill, or 'opening' when it is the amount owed from before. */
  oldest: string | 'opening'
  /** none, no-terms (no days agreed), ok, soon (within 3 days) or late. */
  state: DueState
  /** Days until the oldest bill is due (minus: late); null when no days were agreed. */
  days: number | null
  dueDate: string | null
}

/**
 * Every supplier the shop owes, with when the oldest unpaid bill falls due
 * (its date plus the supplier's days to pay; the rule of the old application,
 * @shop/core/supplierDue). Late first, then the nearest due date.
 */
export async function suppliersDue(ctx: Ctx): Promise<SupplierDueRow[]> {
  const suppliers = await ctx.db.all<{ id: string; name: string; phone: string | null; payment_days: number; total: number }>(
    'SELECT s.id, s.name, s.phone, s.payment_days, b.total FROM suppliers s JOIN supplier_balances b ON b.supplier_id = s.id WHERE s.deleted_at IS NULL AND b.total > 0')
  if (suppliers.length === 0) return []
  const rows = await ctx.db.all<DebtRow>(`${DEBT_ROWS} ORDER BY l.at, l.id`)
  const bySupplier = new Map<string, DebtRow[]>()
  for (const row of rows) bySupplier.set(row.supplier_id, [...(bySupplier.get(row.supplier_id) ?? []), row])
  const today = ctx.now()
  const list = suppliers.flatMap((s): SupplierDueRow[] => {
    const first = openOf(bySupplier.get(s.id) ?? [])[0]
    if (!first) return []
    const oldest = first.opening ? 'opening' : first.date
    const due = supplierDue(oldest, fromPaise(s.total), s.payment_days, today)
    return [{ supplierId: s.id, name: s.name, phone: s.phone, balance: fromPaise(s.total), paymentDays: s.payment_days, oldest, state: due.state, days: due.days, dueDate: due.dueDate }]
  })
  const rank: Record<DueState, number> = { late: 0, soon: 1, ok: 2, 'no-terms': 3, none: 4 }
  return list.sort((a, b) => rank[a.state] - rank[b.state] || (a.days ?? 0) - (b.days ?? 0) || b.balance - a.balance)
}

export interface SupplierTotals {
  suppliers: number
  /** How many suppliers the shop owes. */
  owing: number
  /** What the shop owes in all. */
  owed: number
  /** What suppliers owe the shop in all (goods sent back after paying). */
  owedToShop: number
  /** Owed to suppliers whose oldest bill is past its days to pay (or is from before the app). */
  overdue: number
  overdueCount: number
  /** Owed to suppliers whose oldest bill falls due within 7 days. */
  dueThisWeek: number
  dueThisWeekCount: number
}

export async function supplierTotals(ctx: Ctx): Promise<SupplierTotals> {
  const row = await ctx.db.get<{ suppliers: number; owing: number | null; owed: number | null; back: number | null }>(
    `SELECT COUNT(*) AS suppliers, SUM(CASE WHEN b.total > 0 THEN 1 ELSE 0 END) AS owing, SUM(CASE WHEN b.total > 0 THEN b.total ELSE 0 END) AS owed, SUM(CASE WHEN b.total < 0 THEN -b.total ELSE 0 END) AS back
     FROM suppliers s LEFT JOIN supplier_balances b ON b.supplier_id = s.id WHERE s.deleted_at IS NULL`,
  )
  const due = await suppliersDue(ctx)
  const late = due.filter((d) => d.state === 'late')
  const week = due.filter((d) => d.state !== 'late' && d.days !== null && d.days <= 7)
  const sum = (list: SupplierDueRow[]) => fromPaise(list.reduce((total, d) => total + toPaise(d.balance), 0))
  return {
    suppliers: row?.suppliers ?? 0, owing: row?.owing ?? 0, owed: fromPaise(row?.owed ?? 0), owedToShop: fromPaise(row?.back ?? 0),
    overdue: sum(late), overdueCount: late.length, dueThisWeek: sum(week), dueThisWeekCount: week.length,
  }
}
