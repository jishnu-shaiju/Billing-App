/*
 * The detailed business report (Reports page): figures for a period and the
 * same figures for the period just before it, in one object. The main process
 * builds it; the Reports page shows it and turns it into a file for AI.
 *
 * People (customers, staff, delivery staff) carry a code next to their name.
 * The AI file uses only the codes and never phone numbers, so personal details
 * stay in the shop. Products, categories and suppliers (businesses) keep their names.
 */

export interface ReportPeriod {
  from: string
  to: string
  days: number
}

/** Headline figures for one period. Money in rupees. */
export interface ReportMetrics {
  bills: number
  /** What customers paid for the bills (after every discount). */
  sales: number
  tax: number
  /** Discounts: typed in at the till, from offers, and loyalty points used. */
  manualDiscounts: number
  offerDiscounts: number
  loyaltyDiscounts: number
  /** Returned (credit notes) in the period, and sales after returns. */
  returns: number
  netSales: number
  /** Estimated from today's purchase prices; null when too few products have one. */
  profit: number | null
  marginPercent: number | null
  averageBill: number
  itemsPerBill: number
  walkInBills: number
  customerBills: number
}

export interface BusinessReport {
  generatedAt: string
  period: ReportPeriod
  previousPeriod: ReportPeriod
  current: ReportMetrics
  previous: ReportMetrics
  sales: {
    byDay: Array<{ date: string; weekday: string; bills: number; sales: number }>
    byWeekday: Array<{ weekday: string; days: number; bills: number; sales: number; salesPerDay: number }>
    byHour: Array<{ hour: number; bills: number; sales: number }>
    payments: Array<{ method: string; bills: number; amount: number; share: number }>
    categories: Array<{ name: string; quantity: number; sales: number; share: number; profit: number | null; marginPercent: number | null; previousSales: number }>
    topProducts: Array<{ name: string; category: string; unit: string; quantity: number; sales: number; profit: number | null; marginPercent: number | null; previousSales: number }>
    topProfit: Array<{ name: string; quantity: number; sales: number; profit: number; marginPercent: number }>
    belowCost: Array<{ name: string; lines: number; quantity: number; loss: number }>
    offers: Array<{ name: string; bills: number; units: number; discount: number }>
  }
  returns: {
    count: number
    amount: number
    products: Array<{ name: string; quantity: number; amount: number }>
    reasons: Array<{ reason: string; count: number }>
  }
  customers: {
    uniqueCustomers: number
    newCustomers: number
    returningCustomers: number
    top: Array<{ code: string; name: string; bills: number; sales: number; lastVisit: string }>
    /** Came at least twice in the 90 days before the period, not at all in it. */
    lapsed: { count: number; list: Array<{ code: string; name: string; visitsBefore: number; spentBefore: number; lastVisit: string }> }
    /** Money owed now (not limited to the period). */
    credit: { total: number; customers: number; top: Array<{ code: string; name: string; owed: number }> }
    loyalty: { pointsEarned: number; pointsUsed: number }
  }
  stock: {
    activeProducts: number
    valueAtCost: number
    valueAtPrice: number
    outOfStock: number
    lowStock: { count: number; list: Array<{ name: string; stock: number; unit: string; level: number }> }
    /** Stock on hand with no sale in the last 60 days up to the end of the period. */
    deadStock: { count: number; value: number; list: Array<{ name: string; stock: number; unit: string; value: number; lastSold: string | null }> }
    expiry: { expired: number; expiringIn30Days: number }
    noPurchasePrice: number
  }
  purchases: {
    bills: number
    amount: number
    bySupplier: Array<{ name: string; bills: number; amount: number }>
    supplierDues: { total: number; suppliers: number; top: Array<{ name: string; owed: number }> }
    priceChanges: Array<{ product: string; supplier: string | null; date: string; previousCost: number; cost: number; changePercent: number }>
  }
  staff: {
    people: Array<{
      code: string
      name: string
      job: string
      daysPresent: number
      hoursWorked: number
      lateDays: number
      bills: number
      sales: number
      averageBill: number
      discounts: number
      voids: number
      voidValue: number
      returns: number
      returnValue: number
      cashShort: number
      cashOver: number
    }>
    cash: { daysClosed: number; totalShort: number; totalOver: number; days: Array<{ date: string; closedBy: string; difference: number }> }
  }
  delivery: {
    orders: number
    value: number
    delivered: number
    failedTries: number
    cancelled: number
    complaints: number
    people: Array<{ code: string; name: string; delivered: number; failedTries: number; medianMinutes: number | null; shortage: number }>
  }
  /** How the figures were worked out, and their limits. */
  notes: string[]
}

const rupees = (value: number) => `₹${value.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const num = (value: number) => String(Math.round(value * 1000) / 1000)
const pct = (value: number | null) => (value === null ? '—' : `${Math.round(value * 10) / 10}%`)

/** "+12%" against the previous figure; "new" when there was nothing before. */
export function changeText(current: number, previous: number): string {
  if (!(previous > 0)) return current > 0 ? 'new' : '—'
  const change = Math.round(((current - previous) / previous) * 1000) / 10
  return `${change > 0 ? '+' : ''}${change}%`
}

function table(headers: string[], rows: Array<Array<string | number>>): string {
  if (!rows.length) return '_None._\n'
  const clean = (cell: string | number) => String(cell).replace(/\|/g, '/').replace(/\n/g, ' ')
  return [
    `| ${headers.join(' | ')} |`,
    `| ${headers.map(() => '---').join(' | ')} |`,
    ...rows.map((row) => `| ${row.map(clean).join(' | ')} |`),
  ].join('\n') + '\n'
}

/**
 * The report with people's names taken out (codes only) and no phone numbers:
 * the shape put in the AI file.
 */
export function anonymiseReport(report: BusinessReport): BusinessReport {
  return {
    ...report,
    customers: {
      ...report.customers,
      top: report.customers.top.map((row) => ({ ...row, name: row.code })),
      lapsed: { ...report.customers.lapsed, list: report.customers.lapsed.list.map((row) => ({ ...row, name: row.code })) },
      credit: { ...report.customers.credit, top: report.customers.credit.top.map((row) => ({ ...row, name: row.code })) },
    },
    staff: {
      people: report.staff.people.map((row) => ({ ...row, name: row.code })),
      cash: { ...report.staff.cash, days: report.staff.cash.days.map((row) => ({ ...row, closedBy: codeFor(report, row.closedBy) })) },
    },
    delivery: { ...report.delivery, people: report.delivery.people.map((row) => ({ ...row, name: row.code })) },
  }
}

/** The code of a staff member named in the cash days (their staff code, or "staff"). */
function codeFor(report: BusinessReport, name: string): string {
  if (!name) return ''
  const person = report.staff.people.find((row) => row.name === name)
  return person ? person.code : 'staff'
}

/**
 * A Markdown file for an AI tool: what the shop is, how to read the figures,
 * every section as a table, then the same data as JSON. Names of people are
 * replaced by codes.
 */
export function reportForAi(input: BusinessReport): string {
  const report = anonymiseReport(input)
  const { current: c, previous: p } = report
  const lines: string[] = []
  lines.push(`# Supermarket business report: ${report.period.from} to ${report.period.to}`)
  lines.push('')
  lines.push('A small supermarket in India (GST-inclusive prices, rupees). Compare each figure with the previous period of the same length.')
  lines.push(`Period: ${report.period.from} to ${report.period.to} (${report.period.days} days). Previous period: ${report.previousPeriod.from} to ${report.previousPeriod.to}.`)
  lines.push('People are shown as codes only: C-… customers, S-… staff, D-… delivery staff. Products, categories and suppliers are shown by name.')
  lines.push('')
  lines.push('Suggested questions: What changed most against the previous period and why? Which products or categories should we push, re-price or stop buying? When are we busiest, and is staffing right for it? Which customers are we losing? What looks unusual (discounts, voids, cash differences, below-cost sales)?')
  lines.push('')

  lines.push('## Summary')
  lines.push(table(['Figure', 'This period', 'Previous period', 'Change'], [
    ['Bills', c.bills, p.bills, changeText(c.bills, p.bills)],
    ['Sales (paid, after discounts)', rupees(c.sales), rupees(p.sales), changeText(c.sales, p.sales)],
    ['Returns', rupees(c.returns), rupees(p.returns), changeText(c.returns, p.returns)],
    ['Net sales (after returns)', rupees(c.netSales), rupees(p.netSales), changeText(c.netSales, p.netSales)],
    ['Estimated profit', c.profit === null ? '—' : rupees(c.profit), p.profit === null ? '—' : rupees(p.profit), c.profit === null || p.profit === null ? '—' : changeText(c.profit, p.profit)],
    ['Margin', pct(c.marginPercent), pct(p.marginPercent), ''],
    ['Average bill', rupees(c.averageBill), rupees(p.averageBill), changeText(c.averageBill, p.averageBill)],
    ['Items per bill', num(c.itemsPerBill), num(p.itemsPerBill), changeText(c.itemsPerBill, p.itemsPerBill)],
    ['GST in sales', rupees(c.tax), rupees(p.tax), changeText(c.tax, p.tax)],
    ['Discounts typed at the till', rupees(c.manualDiscounts), rupees(p.manualDiscounts), changeText(c.manualDiscounts, p.manualDiscounts)],
    ['Offer discounts', rupees(c.offerDiscounts), rupees(p.offerDiscounts), changeText(c.offerDiscounts, p.offerDiscounts)],
    ['Loyalty points used', rupees(c.loyaltyDiscounts), rupees(p.loyaltyDiscounts), changeText(c.loyaltyDiscounts, p.loyaltyDiscounts)],
    ['Walk-in bills', c.walkInBills, p.walkInBills, changeText(c.walkInBills, p.walkInBills)],
    ['Bills to known customers', c.customerBills, p.customerBills, changeText(c.customerBills, p.customerBills)],
  ]))

  lines.push('## Sales by day')
  lines.push(table(['Date', 'Day', 'Bills', 'Sales'], report.sales.byDay.map((row) => [row.date, row.weekday, row.bills, rupees(row.sales)])))
  lines.push('## Sales by weekday')
  lines.push(table(['Weekday', 'Days in period', 'Bills', 'Sales', 'Sales per day'], report.sales.byWeekday.map((row) => [row.weekday, row.days, row.bills, rupees(row.sales), rupees(row.salesPerDay)])))
  lines.push('## Sales by hour of the day')
  lines.push(table(['Hour', 'Bills', 'Sales'], report.sales.byHour.map((row) => [`${String(row.hour).padStart(2, '0')}:00`, row.bills, rupees(row.sales)])))
  lines.push('## Payment methods')
  lines.push(table(['Method', 'Bills', 'Amount', 'Share'], report.sales.payments.map((row) => [row.method, row.bills, rupees(row.amount), pct(row.share)])))
  lines.push('## Categories')
  lines.push(table(['Category', 'Quantity', 'Sales', 'Share', 'Previous period', 'Change', 'Profit', 'Margin'], report.sales.categories.map((row) => [
    row.name, num(row.quantity), rupees(row.sales), pct(row.share), rupees(row.previousSales), changeText(row.sales, row.previousSales), row.profit === null ? '—' : rupees(row.profit), pct(row.marginPercent),
  ])))
  lines.push('## Top products by sales')
  lines.push(table(['Product', 'Category', 'Quantity', 'Sales', 'Previous period', 'Change', 'Profit', 'Margin'], report.sales.topProducts.map((row) => [
    row.name, row.category, `${num(row.quantity)} ${row.unit}`, rupees(row.sales), rupees(row.previousSales), changeText(row.sales, row.previousSales), row.profit === null ? '—' : rupees(row.profit), pct(row.marginPercent),
  ])))
  lines.push('## Top products by profit')
  lines.push(table(['Product', 'Quantity', 'Sales', 'Profit', 'Margin'], report.sales.topProfit.map((row) => [row.name, num(row.quantity), rupees(row.sales), rupees(row.profit), pct(row.marginPercent)])))
  lines.push('## Sold below the purchase price')
  lines.push(table(['Product', 'Bill lines', 'Quantity', 'Loss'], report.sales.belowCost.map((row) => [row.name, row.lines, num(row.quantity), rupees(row.loss)])))
  lines.push('## Offers used')
  lines.push(table(['Offer', 'Bills', 'Units', 'Discount given'], report.sales.offers.map((row) => [row.name, row.bills, num(row.units), rupees(row.discount)])))
  lines.push('## Returns')
  lines.push(`${report.returns.count} returns worth ${rupees(report.returns.amount)}.\n`)
  lines.push(table(['Product', 'Quantity', 'Amount'], report.returns.products.map((row) => [row.name, num(row.quantity), rupees(row.amount)])))
  lines.push(table(['Reason', 'Returns'], report.returns.reasons.map((row) => [row.reason, row.count])))

  const cu = report.customers
  lines.push('## Customers')
  lines.push(`${cu.uniqueCustomers} known customers bought (${cu.newCustomers} for the first time, ${cu.returningCustomers} returning). Loyalty points earned: ${cu.loyalty.pointsEarned}, used: ${cu.loyalty.pointsUsed}.\n`)
  lines.push('### Top customers')
  lines.push(table(['Customer', 'Bills', 'Sales', 'Last visit'], cu.top.map((row) => [row.code, row.bills, rupees(row.sales), row.lastVisit])))
  lines.push(`### Customers who stopped coming (${cu.lapsed.count})`)
  lines.push(table(['Customer', 'Visits in the 90 days before', 'Spent then', 'Last visit'], cu.lapsed.list.map((row) => [row.code, row.visitsBefore, rupees(row.spentBefore), row.lastVisit])))
  lines.push(`### Credit owed now: ${rupees(cu.credit.total)} by ${cu.credit.customers} customers`)
  lines.push(table(['Customer', 'Owes'], cu.credit.top.map((row) => [row.code, rupees(row.owed)])))

  const st = report.stock
  lines.push('## Stock (today)')
  lines.push(table(['Figure', 'Value'], [
    ['Products on sale', st.activeProducts],
    ['Stock value at purchase price', rupees(st.valueAtCost)],
    ['Stock value at selling price', rupees(st.valueAtPrice)],
    ['Out of stock', st.outOfStock],
    ['Low stock', st.lowStock.count],
    ['Dead stock (no sale in 60 days)', `${st.deadStock.count} products, ${rupees(st.deadStock.value)}`],
    ['Batches expired', st.expiry.expired],
    ['Batches expiring in 30 days', st.expiry.expiringIn30Days],
    ['Products with no purchase price', st.noPurchasePrice],
  ]))
  lines.push('### Low stock')
  lines.push(table(['Product', 'Stock', 'Low-stock level'], st.lowStock.list.map((row) => [row.name, `${num(row.stock)} ${row.unit}`, num(row.level)])))
  lines.push('### Dead stock')
  lines.push(table(['Product', 'Stock', 'Value at cost', 'Last sold'], st.deadStock.list.map((row) => [row.name, `${num(row.stock)} ${row.unit}`, rupees(row.value), row.lastSold ?? 'never'])))

  const pu = report.purchases
  lines.push('## Purchases')
  lines.push(`${pu.bills} purchase bills worth ${rupees(pu.amount)}. Owed to suppliers now: ${rupees(pu.supplierDues.total)} (${pu.supplierDues.suppliers} suppliers).\n`)
  lines.push(table(['Supplier', 'Bills', 'Amount'], pu.bySupplier.map((row) => [row.name, row.bills, rupees(row.amount)])))
  lines.push('### Purchase price changes')
  lines.push(table(['Product', 'Supplier', 'Date', 'Before', 'Now', 'Change'], pu.priceChanges.map((row) => [row.product, row.supplier ?? '—', row.date, rupees(row.previousCost), rupees(row.cost), pct(row.changePercent)])))

  lines.push('## Staff')
  lines.push(table(['Staff', 'Job', 'Days present', 'Hours', 'Late days', 'Bills', 'Sales', 'Average bill', 'Discounts', 'Items removed', 'Value removed', 'Refunds', 'Refund value', 'Cash short', 'Cash over'],
    report.staff.people.map((row) => [row.code, row.job, row.daysPresent, num(row.hoursWorked), row.lateDays, row.bills, rupees(row.sales), rupees(row.averageBill), rupees(row.discounts), row.voids, rupees(row.voidValue), row.returns, rupees(row.returnValue), rupees(row.cashShort), rupees(row.cashOver)])))
  const cash = report.staff.cash
  lines.push(`### Cash register: ${cash.daysClosed} days closed, short ${rupees(cash.totalShort)} in all, over ${rupees(cash.totalOver)} in all`)
  lines.push(table(['Date', 'Closed by', 'Difference (counted − expected)'], cash.days.map((row) => [row.date, row.closedBy, rupees(row.difference)])))

  const de = report.delivery
  lines.push('## Delivery orders')
  lines.push(`${de.orders} orders worth ${rupees(de.value)}: ${de.delivered} delivered, ${de.failedTries} failed tries, ${de.cancelled} cancelled, ${de.complaints} complaints.\n`)
  lines.push(table(['Delivery staff', 'Delivered', 'Failed tries', 'Typical minutes', 'Cash short'], de.people.map((row) => [row.code, row.delivered, row.failedTries, row.medianMinutes ?? '—', rupees(row.shortage)])))

  lines.push('## Notes on the figures')
  for (const note of report.notes) lines.push(`- ${note}`)
  lines.push('')
  lines.push('## Data (JSON)')
  lines.push('```json')
  lines.push(JSON.stringify(report, null, 1))
  lines.push('```')
  return lines.join('\n') + '\n'
}
