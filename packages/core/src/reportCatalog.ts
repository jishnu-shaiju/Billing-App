/*
 * Every report on the Reports page: its group, a one-line description, the
 * filters it takes, and how it compares, charts and opens details.
 */

export type ReportGroup = 'overview' | 'sales' | 'gst' | 'customers' | 'stock' | 'suppliers' | 'staff'

export const REPORT_GROUPS: Array<{ id: ReportGroup; label: string; description: string }> = [
  { id: 'overview', label: 'Overview', description: 'Everything in one report, ready to analyse with AI.' },
  { id: 'sales', label: 'Sales', description: 'What sold, when, how it was paid, and the profit on it.' },
  { id: 'gst', label: 'GST and tax', description: 'Tax by rate, HSN summary, B2B invoices, credit notes and the GST filing pack.' },
  { id: 'customers', label: 'Customers', description: 'Who buys, how much, and who owes money.' },
  { id: 'stock', label: 'Stock', description: 'What is on the shelf, what is running low or expiring, and how stock moved.' },
  { id: 'suppliers', label: 'Suppliers', description: 'Purchases, money owed to suppliers and payments made.' },
  { id: 'staff', label: 'Staff', description: 'Sales per cashier and items removed from bills.' },
]

export type ReportFilterKey = 'category' | 'product' | 'customer' | 'cashier' | 'paymentMethod' | 'supplier'

export const FILTER_LABELS: Record<ReportFilterKey, string> = {
  category: 'Category',
  product: 'Product',
  customer: 'Customer',
  cashier: 'Cashier',
  paymentMethod: 'Payment',
  supplier: 'Supplier',
}

export interface ReportFilters {
  categoryId?: number | null
  productId?: number | null
  customerId?: number | null
  cashier?: string | null
  paymentMethod?: string | null
  supplierId?: number | null
}

/** The field in ReportFilters each filter sets. */
export const FILTER_FIELDS: Record<ReportFilterKey, keyof ReportFilters> = {
  category: 'categoryId',
  product: 'productId',
  customer: 'customerId',
  cashier: 'cashier',
  paymentMethod: 'paymentMethod',
  supplier: 'supplierId',
}

/** What clicking a row opens: the bills, purchases or lines behind it, for the same dates. */
export type DrillKind = 'day' | 'product' | 'category' | 'customer' | 'supplier' | 'invoice' | 'cashier' | 'paymentMethod' | 'hour'

export interface ReportDef {
  id: string
  label: string
  group: ReportGroup
  description: string
  /** False for a snapshot of today (no date range). */
  dated: boolean
  filters: ReportFilterKey[]
  /** The row column that is the same thing in two periods (to compare), and the figure compared. */
  compareKey?: string
  compareValue?: string
  /** A chart of one figure per row. */
  chart?: { kind: 'line' | 'bar'; label: string; value: string }
  /** Clicking a row: what it is, and the column holding its id (or day, name). */
  drill?: { kind: DrillKind; key: string }
}

const SALES_FILTERS: ReportFilterKey[] = ['category', 'product', 'customer', 'cashier', 'paymentMethod']

export const REPORTS: ReportDef[] = [
  { id: 'detailed', label: 'Detailed business report', group: 'overview', dated: true, filters: [], description: 'Sales and profit, customers, stock, purchases, staff, cash and delivery against the period before. Export it for AI.' },

  { id: 'daily-sales', label: 'Daily sales', group: 'sales', dated: true, filters: SALES_FILTERS, description: 'Bills and sales for each day.', compareValue: 'totalAmount', chart: { kind: 'line', label: 'period', value: 'totalAmount' }, drill: { kind: 'day', key: 'period' } },
  { id: 'weekly-sales', label: 'Weekly sales', group: 'sales', dated: true, filters: SALES_FILTERS, description: 'Bills and sales for each week (Monday to Sunday).', compareValue: 'totalAmount', chart: { kind: 'bar', label: 'period', value: 'totalAmount' } },
  { id: 'monthly-sales', label: 'Monthly sales', group: 'sales', dated: true, filters: SALES_FILTERS, description: 'Bills and sales for each month.', compareValue: 'totalAmount', chart: { kind: 'bar', label: 'period', value: 'totalAmount' } },
  { id: 'yearly-sales', label: 'Yearly sales', group: 'sales', dated: true, filters: SALES_FILTERS, description: 'Bills and sales for each calendar year.', compareValue: 'totalAmount', chart: { kind: 'bar', label: 'period', value: 'totalAmount' } },
  { id: 'hourly-sales', label: 'Sales by hour', group: 'sales', dated: true, filters: SALES_FILTERS, description: 'When the shop is busiest: bills and sales in each hour of the day.', compareKey: 'hour', compareValue: 'totalAmount', chart: { kind: 'bar', label: 'hour', value: 'totalAmount' }, drill: { kind: 'hour', key: 'hour' } },
  { id: 'product-sales', label: 'Product-wise sales', group: 'sales', dated: true, filters: ['category', 'customer', 'cashier', 'paymentMethod'], description: 'Quantity and sales of each product.', compareKey: 'productId', compareValue: 'totalSales', drill: { kind: 'product', key: 'productId' } },
  { id: 'profit-product', label: 'Profit by product', group: 'sales', dated: true, filters: ['category', 'customer', 'cashier'], description: 'Sales, cost and profit of each product (cost from today’s purchase price).', compareKey: 'productId', compareValue: 'profit', drill: { kind: 'product', key: 'productId' } },
  { id: 'profit-category', label: 'Profit by category', group: 'sales', dated: true, filters: ['customer', 'cashier'], description: 'Sales, cost and profit of each category.', compareKey: 'categoryId', compareValue: 'profit', chart: { kind: 'bar', label: 'categoryName', value: 'profit' }, drill: { kind: 'category', key: 'categoryId' } },
  { id: 'payment-mode', label: 'Payment methods', group: 'sales', dated: true, filters: ['cashier', 'customer'], description: 'Money taken by cash, UPI, card and other methods (a split bill counts under each).', compareKey: 'paymentMethod', compareValue: 'totalAmount', chart: { kind: 'bar', label: 'paymentMethod', value: 'totalAmount' }, drill: { kind: 'paymentMethod', key: 'paymentMethod' } },
  { id: 'discounts', label: 'Discounts and offers', group: 'sales', dated: true, filters: ['cashier'], description: 'Money given away: offers, discounts typed at the till and loyalty points.', compareKey: 'source', compareValue: 'amount' },

  { id: 'gst', label: 'GST by rate', group: 'gst', dated: true, filters: [], description: 'Taxable value, CGST, SGST and IGST for each GST rate, net of returns.' },
  { id: 'hsn-summary', label: 'GSTR-1: HSN summary', group: 'gst', dated: true, filters: [], description: 'Quantity, value and tax for each HSN code, net of returns.' },
  { id: 'b2b', label: 'GSTR-1: B2B invoices', group: 'gst', dated: true, filters: [], description: 'Sales to customers with a GSTIN, one row per invoice and rate.', drill: { kind: 'invoice', key: 'invoiceId' } },
  { id: 'sales-returns', label: 'Sales returns (credit notes)', group: 'gst', dated: true, filters: [], description: 'Every return in the period, with its tax and how it was refunded.', drill: { kind: 'invoice', key: 'invoiceId' } },

  { id: 'customer-sales', label: 'Customer-wise sales', group: 'customers', dated: true, filters: ['category', 'product', 'cashier', 'paymentMethod'], description: 'Bills and sales for each customer.', compareKey: 'customerId', compareValue: 'totalSales', drill: { kind: 'customer', key: 'customerId' } },
  { id: 'dues-ageing', label: 'Customer dues by age', group: 'customers', dated: false, filters: [], description: 'Money owed by each customer today, split by how old the bills are.', drill: { kind: 'customer', key: 'customerId' } },

  { id: 'stock-valuation', label: 'Stock value', group: 'stock', dated: false, filters: ['category'], description: 'Stock on hand today and its value at purchase price.', drill: { kind: 'product', key: 'productId' } },
  { id: 'low-stock', label: 'Low stock', group: 'stock', dated: false, filters: ['category'], description: 'Products at or below their low-stock level today.', drill: { kind: 'product', key: 'productId' } },
  { id: 'expiry', label: 'Expiry', group: 'stock', dated: false, filters: [], description: 'Batches expired or expiring soon, with the quantity estimated left.' },
  { id: 'wastage', label: 'Wastage', group: 'stock', dated: true, filters: ['category', 'product'], description: 'Stock lost without being sold: damaged, expired, lost or stolen, used in the shop, returned damaged and short in a count, at cost price.', drill: { kind: 'product', key: 'productId' } },
  { id: 'stock-movement', label: 'Stock movement', group: 'stock', dated: true, filters: ['category', 'product'], description: 'For each product: stock at the start, bought, sold, returned, corrected, and at the end.', drill: { kind: 'product', key: 'productId' } },

  { id: 'purchase', label: 'Purchases', group: 'suppliers', dated: true, filters: ['supplier'], description: 'Purchase bills in the period.', drill: { kind: 'supplier', key: 'supplierId' } },
  { id: 'supplier-balances', label: 'Money owed to suppliers', group: 'suppliers', dated: false, filters: [], description: 'What each supplier is owed today.', drill: { kind: 'supplier', key: 'supplierId' } },
  { id: 'supplier-payments', label: 'Payments to suppliers', group: 'suppliers', dated: true, filters: ['supplier'], description: 'Money paid to suppliers in the period.' },

  { id: 'cashier-sales', label: 'Sales by cashier', group: 'staff', dated: true, filters: ['paymentMethod'], description: 'Bills, sales, average bill and discounts for each person who billed.', compareKey: 'cashier', compareValue: 'totalAmount', chart: { kind: 'bar', label: 'cashier', value: 'totalAmount' }, drill: { kind: 'cashier', key: 'cashier' } },
  { id: 'removed-items', label: 'Items removed from bills', group: 'staff', dated: true, filters: ['cashier'], description: 'Items taken off bills before they were paid, by whom and why.' },
]

export const REPORT_IDS = new Set(REPORTS.map((report) => report.id))

export function reportDef(id: string): ReportDef | undefined {
  return REPORTS.find((report) => report.id === id)
}

/** Checks filters from the page: positive ids, short text, known payment methods. */
export function cleanFilters(input: unknown): ReportFilters {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const id = (value: unknown) => (Number.isInteger(Number(value)) && Number(value) > 0 ? Number(value) : null)
  const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, 80) : null)
  const method = text(raw.paymentMethod)
  return {
    categoryId: id(raw.categoryId),
    productId: id(raw.productId),
    customerId: id(raw.customerId),
    cashier: text(raw.cashier),
    paymentMethod: method && /^[a-z_]{2,20}$/.test(method) ? method : null,
    supplierId: id(raw.supplierId),
  }
}
/** Choices for the filters (names only). */
export interface ReportFilterOptions {
  categories: Array<{ id: number; name: string }>
  products: Array<{ id: number; name: string; categoryId: number | null }>
  customers: Array<{ id: number; name: string }>
  cashiers: string[]
  suppliers: Array<{ id: number; name: string }>
  paymentMethods: string[]
}


/** A report table sent to be printed or saved as a PDF (cells already formatted). */
export interface PrintableTable {
  title: string
  subtitle: string
  columns: Array<{ label: string; numeric: boolean }>
  rows: string[][]
  totals: string[] | null
  notes: string[]
}
