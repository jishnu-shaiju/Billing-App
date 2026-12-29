import type { CashierSpeed } from './cashierSpeed'

// Product types
export type UserRole = 'Admin' | 'Manager' | 'Cashier'

export interface AuthenticatedUser {
  id: number
  username: string
  role: UserRole
  fullName: string
  active: boolean
  /** True while the account still has to replace a default or temporary password. */
  mustChangePassword?: boolean
  /** Extra permissions on top of the role (see shared/staffPermissions). */
  permissions?: string[]
}

export interface User {
  id: number
  username: string
  passwordHash?: string
  role: UserRole
  fullName: string
  active: boolean
  createdAt: string
  /** Must choose a new password at the next sign-in (new account or reset). */
  mustChangePassword?: boolean
  /** Last sign-in (UTC, from the activity log); null if never. */
  lastLoginAt?: string | null
  /** The employee this login belongs to (Employees page), or null. */
  employeeId?: number | null
  employeeName?: string | null
  /** False when that employee is marked as left. */
  employeeActive?: boolean | null
  /** The owner's login: not someone on the Employees page, so it is not asked to be linked. */
  notStaff?: boolean
}

export interface ActivityLog {
  id: number
  userId: number | null
  action: string
  details: string
  timestamp: string
  userName?: string
  fullName?: string
  /** The counter it was done at; set only when the shop has more than one. */
  counterName?: string
}

/** Settings > Activity filters. `from`/`to` are instants (ISO); `userId` 0 = no user (system). */
export interface ActivityLogFilter {
  from?: string
  to?: string
  userId?: number | null
  group?: import('./activityLog').ActivityGroup | null
  importantOnly?: boolean
  text?: string
  limit?: number
  offset?: number
}

export interface ActivityLogPage {
  rows: ActivityLog[]
  total: number
}

// Product types
export interface Product {
  id: number
  name: string
  itemcode?: string
  short_name?: string
  /** Malayalam name, printed on the receipt when the receipt language includes Malayalam. */
  name_ml?: string
  /** Maximum retail price; the selling price may not be above it. */
  mrp?: number | null
  /** HSN code (4, 6 or 8 digits), printed on the bill and used for the GSTR-1 HSN summary. */
  hsn?: string | null
  barcode: string
  sku: string
  categoryId: number
  /** Main (usual) supplier. */
  purchasePlaceId?: number
  /** Other suppliers it is also bought from (not the main one). */
  otherSupplierIds?: number[]
  purchasePrice: number
  sellingPrice: number
  price: number
  cost: number
  gstSlab: 0 | 5 | 12 | 18 | 28
  unit: 'Nos' | 'Kg' | 'Litre' | 'Packet' | string
  stockQty: number
  shelf_location?: string
  lowStockThreshold?: number
  active: boolean
  description?: string
  imageUrl?: string
  createdAt: string
  updatedAt: string
  categoryName?: string
  /** Quick keys only: the category's stripe colour, or null. */
  categoryColor?: string | null
}

export interface Category {
  id: number
  name: string
  description?: string
  createdAt: string
  updatedAt: string
  /** Defaults filled in on a new product in this category (null = none). */
  defaultGst?: number | null
  defaultHsn?: string | null
  defaultUnit?: string | null
  defaultLowStock?: number | null
  defaultSupplierId?: number | null
  /** The main category this one sits inside (one level only), or null. */
  parentId?: number | null
  /** Stripe colour on its quick keys (from CATEGORY_COLORS), or null. */
  color?: string | null
  /** Order of its quick keys on the till (1 first), or null. */
  tillOrder?: number | null
}

// Customer types
export interface Customer {
  id: number
  name: string
  email?: string
  phone?: string
  gstNumber?: string
  address?: string
  city?: string
  /** Delivery area (street / locality), to sort delivery rounds. */
  area?: string
  /** Kept for deliveries: gate code, landmark, "call before coming". */
  deliveryNotes?: string
  /** Map location for deliveries (a Google Maps link). */
  location?: string
  /** The shop's notes about the customer, shown on the till. */
  notes?: string
  /** Day and month only, "MM-DD" (null = not set). */
  birthday?: string | null
  anniversary?: string | null
  state?: string
  zipCode?: string
  creditLimit: number
  outstandingBalance: number
  loyaltyPoints: number
  active: boolean
  createdAt: string
  updatedAt: string
  /** Date of the customer's latest bill (customer list only). */
  lastVisit?: string | null
}

// Supplier types
export interface Supplier {
  id: number
  name: string
  contact_person?: string
  phone?: string
  email?: string
  address?: string
  /** GST number, checked when saved. */
  gstin?: string
  /** Days the supplier gives to pay a bill (0 = not set). */
  paymentDays?: number
  active: boolean
  createdAt: string
  updatedAt: string
}

// Stock types
export interface Stock {
  id: number
  productId: number
  quantity: number
  reorderLevel: number
  reorderQuantity: number
  lastRestockDate?: string
  createdAt: string
  updatedAt: string
}

export interface StockMovement {
  id: number
  product_id: number
  change_qty: number
  type: 'add' | 'remove' | 'correction' | 'purchase'
  reason?: string
  user_id?: number
  created_at: string
}

export interface Purchase {
  id: number
  supplierId: number
  supplierName?: string
  invoiceNumber: string
  purchaseDate: string
  totalAmount: number
  status?: string // 'completed', 'held', 'pending'
  /** cash / credit / cheque / online, as chosen when buying. */
  paymentTerms?: string | null
  /** The supplier's own bill number. */
  supplierBillNo?: string | null
  /** Paid to the supplier together with this purchase. */
  paidAtPurchase?: number
  createdAt: string
}

export interface PurchaseItem {
  id: number
  purchaseId: number
  productId: number
  quantity: number
  purchasePrice: number
  gstSlab: number
  /** Batch / lot number printed on the pack. */
  batchNo?: string | null
  /** Expiry date of this batch (YYYY-MM-DD). */
  expiryDate?: string | null
  createdAt: string
}

export interface SalesReportRow {
  period: string
  invoiceCount: number
  totalAmount: number
  totalTax: number
}

export interface GstReportRow {
  gstSlab: number
  taxableAmount: number
  cgst: number
  sgst: number
  gstAmount: number
  invoiceCount: number
}

/** GSTR-1 HSN summary: one row per HSN code, GST rate and unit. */
export interface HsnSummaryRow {
  hsn: string
  description: string
  unit: string
  gstSlab: number
  quantity: number
  totalValue: number
  taxableAmount: number
  cgst: number
  sgst: number
}

/** GSTR-1 B2B: invoices to customers with a GSTIN, one row per invoice and GST rate. */
export interface B2bInvoiceRow {
  gstin: string
  customerName: string
  invoiceNumber: string
  invoiceDate: string
  invoiceValue: number
  placeOfSupply: string
  gstSlab: number
  taxableAmount: number
  cgst: number
  sgst: number
}

export interface ProductSalesReportRow {
  productId: number
  productName: string
  quantitySold: number
  totalSales: number
}

export interface CustomerSalesReportRow {
  customerId: number | null
  customerName: string
  invoiceCount: number
  totalSales: number
}

export interface PurchaseReportRow {
  id: number
  supplierId: number | null
  supplierName: string
  invoiceNumber: string
  purchaseDate: string
  totalAmount: number
  createdAt: string
}

export interface StockValuationReportRow {
  productId: number
  productName: string
  purchasePrice: number
  quantity: number
  valuation: number
}

export interface LowStockReportRow {
  productId: number
  productName: string
  quantity: number
  reorderLevel: number
  lowStockThreshold?: number
}

export interface PaymentModeReportRow {
  paymentMethod: string
  invoiceCount: number
  totalAmount: number
}

// Invoice types
export interface Invoice {
  id: number
  invoiceNumber: string
  customerId?: number
  invoiceDate: string
  totalAmount: number
  tax: number
  discount: number
  paymentMethod: 'cash' | 'card' | 'cheque' | 'upi' | 'split'
  status: 'completed' | 'cancelled' | 'pending'
  amountReceived: number
  remainingDue: number
  /** 1 = sold to a GSTIN of another state: the GST on this bill is IGST. */
  igst?: number
  /** Added to reach a whole rupee (already inside totalAmount). */
  round_off?: number
  /** JSON list of {method, amount} for a split payment. */
  payment_split?: string | null
  /** Loyalty points used on this bill and the discount they gave. */
  loyalty_redeemed?: number
  loyalty_discount?: number
  /** Bill offer (spend ₹X get ₹Y off) the bill got: its name and discount (part of discount). */
  bill_offer_id?: number | null
  bill_offer_name?: string | null
  bill_offer_discount?: number
  /** Loyalty points earned on this bill. */
  loyalty_earned?: number
  /** The Razorpay payment that paid the bill's UPI part, and the customer's UPI ID. */
  upi_payment_id?: string | null
  upi_payer?: string | null
  notes?: string
  createdAt: string
  updatedAt: string
}

/** A bill as listed on the Transactions page. */
export interface SalesListRow extends Invoice {
  customerName?: string | null
  /** Total of all returns (credit notes) on this bill. */
  returnedTotal: number
  /** Paid after the bill was made (e.g. on delivery or from the Transactions page). */
  paidLater: number
  /** Number of item lines on the bill. */
  itemCount: number
  /** Who made the bill; null for bills made before this was recorded. */
  billedBy: string | null
  /** The counter the bill was made at; null while the shop has one counter. */
  counterName?: string | null
  customerPhone?: string | null
  /** Product names on the bill, joined with " | " (for search). */
  itemNames: string
  /** The bill was made for a delivery order. */
  isDelivery: boolean
}

/** One step in a bill's life, for the bill history on the Transactions page. */
export interface BillHistoryEvent {
  at: string
  kind: 'created' | 'paid' | 'paid-later' | 'delivered' | 'returned' | 'cancelled'
  title: string
  detail?: string
  /** Who did it, when known. */
  by?: string | null
}

/** A customer's bills and payments, for the Transactions page. */
export interface CustomerHistory {
  customer: { id: number; name: string; phone: string | null; outstanding: number }
  /** Newest first, at most CUSTOMER_HISTORY_LIMIT. */
  bills: SalesListRow[]
  payments: Array<{ id: number; amount: number; method: string | null; notes: string | null; createdAt: string; invoiceNumber: string | null }>
  totals: { bills: number; spent: number; firstVisit: string | null; lastVisit: string | null }
}

export interface InvoiceItem {
  id: number
  invoiceId: number
  productId: number
  quantity: number
  unitPrice: number
  discount: number
  total: number
  /** MRP when the item was sold. */
  mrp?: number | null
  /** GST as charged on this line when it was sold. */
  gst_rate?: number | null
  taxable_value?: number | null
  tax_amount?: number | null
  hsn?: string | null
  /** Offer applied to this line (its discount is inside `discount`). */
  offer_id?: number | null
  offer_name?: string | null
  offer_discount?: number | null
  createdAt: string
  updatedAt: string
}

export interface HeldBillItem {
  productId: number
  name: string
  quantity: number
  unitPrice: number
  discount: number
  total: number
}

export interface HeldBill {
  id: number
  reference: string
  customerId?: number
  customerName?: string
  paymentMethod: string
  notes?: string
  subtotal: number
  tax: number
  discount: number
  total: number
  items: HeldBillItem[]
  /** The counter that put it aside. */
  counterId?: number
  /** That counter's name; set only when the shop has more than one. */
  counterName?: string
  /** Put aside at the counter that is asking (parked tabs show only these). */
  ownCounter?: boolean
  createdAt: string
  updatedAt: string
}

// Dashboard types
export interface DashboardStats {
  totalSales: number
  totalCustomers: number
  totalProducts: number
  lowStockProducts: number
  todaySales: number
}

export interface Settings {
  id?: number
  storeName?: string
  address?: string
  phone?: string
  gstNumber?: string
  logoPath?: string
  defaultGstSlab?: number
  receiptFooter?: string
  printerName?: string
  lowStockThresholdDefault?: number
  /** Which name of a product is printed: its English name, or its Malayalam name ('short_name' is the old value for that). */
  receiptProductNameMode?: 'name' | 'name_ml'
  receiptLanguage?: ReceiptLanguage
  /** Round bill totals to the nearest rupee. */
  roundOff?: boolean
  /** Sales go through when the stock on record is short; the stock goes below zero (while opening stock is being entered). */
  sellWhenShort?: boolean
  /** Open the cash drawer (through the receipt printer) after a sale paid in cash. */
  cashDrawer?: boolean
  /** Weighing-scale barcodes: prefix, item code length and whether the barcode carries weight or price. */
  scaleBarcode?: boolean
  scalePrefix?: string
  scaleCodeLength?: number
  scaleValueKind?: 'weight' | 'price'
  /** Warn about batches that expire within this many days. */
  expiryAlertDays?: number
  /** Loyalty: points earned per ₹100 of bill, rupee value of one point, fewest points that can be used. */
  loyaltyEnabled?: boolean
  loyaltyEarnPer100?: number
  loyaltyPointValue?: number
  loyaltyMinRedeem?: number
  /** Bill number prefix, e.g. INV -> INV-2627-00001. */
  invoicePrefix?: string
  /** Receipt paper roll: 58 or 80 mm. */
  paperWidth?: PaperWidth
  /** Copies printed of each sale receipt (1–3). */
  receiptCopies?: number
  /** Print a UPI QR for the amount due on sale receipts (uses the UPI ID in Delivery & UPI). */
  receiptUpiQr?: boolean
  /** Print offers starting in the next 7 days at the bottom of receipts. */
  receiptComingOffers?: boolean
  /** Lock the screen after this many idle minutes; 0 = never. */
  autoLockMinutes?: number
  /** Remind to copy a backup off this computer after this many days; 0 = never. */
  backupReminderDays?: number
  /** A Cashier's bill discount above this % of the bill needs a Manager or Admin to approve; 0 = never. */
  discountApprovalPercent?: number
  /** A Cashier removing items worth this much (₹) or more needs a Manager or Admin (0 = never ask). */
  voidApprovalAmount?: number
  /** Closing the day short or over by more than this (₹) needs a reason, and a Manager or Admin for a Cashier (0 = never ask). */
  cashDifferenceLimit?: number
  /** The owner's WhatsApp number: the day-close report is sent there. */
  ownerWhatsApp?: string
  /** Remind to move cash to the safe when the drawer holds more than this (₹, 0 = never). */
  drawerCashLimit?: number
  /** Remind to close the day after this local time ("HH:MM"); "" = never. */
  closeReminderTime?: string
  theme?: string
  updatedAt?: string
}

/** A settings save from the activity log; `changes` is null for saves logged before changes were recorded. */
export interface SettingsChangeEntry {
  id: number
  timestamp: string
  userName: string | null
  changes: Array<{ field: string; label: string; from: string; to: string; was?: string | number | boolean | null }> | null
}

/** Receipt paper roll width in mm. */
export type PaperWidth = 58 | 80

export function normalizePaperWidth(value: unknown): PaperWidth {
  return Number(value) === 58 ? 58 : 80
}

/** Language of the printed receipt: English only, Malayalam only, or both. */
export type ReceiptLanguage = 'en' | 'ml' | 'both'

/** The saved choice of printed product name. 'short_name' is the old value from when Malayalam names were kept in the short name. */
export function normalizeProductNameMode(value: unknown): 'name' | 'name_ml' {
  return value === 'name_ml' || value === 'short_name' ? 'name_ml' : 'name'
}

export function normalizeReceiptLanguage(value: unknown): ReceiptLanguage {
  return value === 'en' || value === 'ml' ? value : 'both'
}

// IPC Response types
export interface ApiResponse<T> {
  success: boolean
  data?: T
  error?: string
}

export interface DashboardTopProduct {
  productId: number
  productName: string
  quantitySold: number
  totalSales: number
}

export interface DashboardRecentInvoice {
  id: number
  invoiceNumber: string
  invoiceDate: string
  totalAmount: number
  customerName?: string
  paymentMethod?: string
  status?: string
}

export interface DashboardPendingPayment {
  id: number
  name: string
  outstandingBalance: number
}

export interface DashboardInventorySummary {
  totalProducts: number
  totalStockValue: number
}

export interface DashboardSalesTrendPoint {
  date: string
  sales: number
  invoiceCount: number
}

export interface DashboardSummary {
  todaySales: number
  totalRevenue: number
  invoiceCount: number
  lowStockProducts: Product[]
  topSellingProducts: DashboardTopProduct[]
  recentTransactions: DashboardRecentInvoice[]
  salesTrend: DashboardSalesTrendPoint[]
  pendingCustomerPayments: DashboardPendingPayment[]
  inventorySummary: DashboardInventorySummary
  /** Purchases recorded in the last 30 days (the app has no other expense records). */
  purchasesLast30Days: number
  /** Money customers still owe. */
  totalOutstanding: number
}

/** A line of a completed invoice, with how much of it can still be returned. */
export interface ReturnableLine {
  invoiceItemId: number
  productId: number
  productName: string
  soldQty: number
  returnedQty: number
  returnableQty: number
  /** Refund per unit: what the customer paid per unit after discounts. */
  unitRefund: number
}

/** Items brought back in the same visit, whose value pays towards the new bill (an exchange). */
export interface ExchangeRequest {
  invoiceId: number
  /** damaged: written off instead of going back into stock. */
  lines: Array<{ invoiceItemId: number; quantity: number; damaged?: boolean }>
  /** How any credit left over after the new bill is paid back. */
  refundMethod?: string
  reason?: string
}

/** An old bill found for an exchange: its returnable lines and money still due. */
export interface ExchangeBill {
  invoiceId: number
  invoiceNumber: string
  invoiceDate: string
  customerId?: number | null
  customerName?: string | null
  due: number
  lines: ReturnableLine[]
}

/** What an exchange did, returned with the new invoice. */
export interface ExchangeResult {
  returnId: number
  returnNumber: string
  /** Credit spent on the new bill. */
  applied: number
  /** Credit paid back to the customer (by refundMethod). */
  refund: number
  refundMethod?: string | null
}

/** A sales return (credit note) against an invoice. */
export interface SalesReturn {
  id: number
  returnNumber: string
  /** The bill the items came from; null for a return without a bill. */
  invoiceId: number | null
  invoiceNumber: string | null
  customerId?: number | null
  returnDate: string
  totalAmount: number
  tax: number
  roundOff: number
  /** Part of the return that reduced money still due on the invoice. */
  dueAdjusted: number
  /** Part paid back to the customer. */
  refundAmount: number
  refundMethod?: string | null
  /** Part spent on a new bill (an exchange) instead of being paid back. */
  exchangeAmount?: number
  exchangeInvoiceId?: number | null
  reason?: string | null
  createdBy?: string | null
  /** Refund given as store credit (refundMethod 'voucher'): the voucher's id, code and last day. */
  voucherId?: number | null
  voucherCode?: string | null
  voucherExpiresOn?: string | null
}

export interface SalesReturnItem {
  id: number
  /** The bill line; null for a return without a bill. */
  invoiceItemId: number | null
  productId: number
  productName?: string | null
  quantity: number
  unitPrice: number
  total: number
  gstRate: number
  taxableValue: number
  taxAmount: number
  hsn?: string | null
  /** Damaged: written off, not put back on the shelf. */
  damaged?: boolean
}

/** Cash register day (open → close). */
export interface CashSession {
  id: number
  /** The billing counter whose drawer this day is for (1 = the main computer). */
  counterId?: number
  counterName?: string | null
  /** How many counters the shop has (the counter's name is shown only when there is more than one). */
  counterCount?: number
  openedAt: string
  openedBy?: string | null
  openingCash: number
  closedAt?: string | null
  closedBy?: string | null
  expectedCash?: number | null
  countedCash?: number | null
  notes?: string | null
  /** The Manager or Admin who let a Cashier close the day with a large difference. */
  differenceApprovedBy?: string | null
  status: 'open' | 'closed'
  /** Notes and coins counted at opening (JSON of note → pieces), and what the last close left for this day. */
  openingCounts?: string | null
  openingExpected?: number | null
  /** Cash left in the drawer for the next day, and where the rest went ('safe' or 'owner'). */
  floatLeft?: number | null
  restTo?: 'safe' | 'owner' | null
  /** UPI app and card machine totals typed at close. */
  upiReported?: number | null
  cardReported?: number | null
  /** Who had the drawer at close (after any hand-over). */
  closedHolder?: string | null
}

/** The drawer counted during the day: a spot check, or a hand-over to the next cashier. */
export interface CashCount {
  id: number
  sessionId: number
  kind: 'spot' | 'handover'
  counted: number
  expected: number
  /** counted − expected for the day so far. */
  difference: number
  holder: string | null
  nextHolder: string | null
  notes: string | null
  createdBy: string | null
  createdAt: string
}

/** Money in the safe: safe drops from the drawer, cash moved to the drawer, bank, owner, left at close. */
export interface SafeEntry {
  /** 'drop' and 'to-drawer' come from the drawer's cash in / out. */
  kind: 'drop' | 'to-drawer' | 'bank' | 'taken' | 'added' | 'close'
  amount: number
  /** +1 into the safe, −1 out of it. */
  sign: 1 | -1
  note: string | null
  createdBy: string | null
  createdAt: string
}

export interface SafeSummary {
  balance: number
  entries: SafeEntry[]
}

export interface DrawerOpen {
  id: number
  sessionId: number | null
  reason: string
  createdBy: string | null
  createdAt: string
}

/** Drawer differences given to the person who had the drawer (see shared/cashRegister). */
export interface CashierShortage {
  cashier: string
  counts: number
  short: number
  over: number
  /** Counts short by more than ₹50. */
  shortTimes: number
}

export interface CashMovement {
  id: number
  sessionId: number
  kind: 'in' | 'out'
  amount: number
  reason: string
  createdBy?: string | null
  createdAt: string
  /** A wrong entry cancelled by a Manager: kept, crossed out, left out of the sums. */
  cancelledAt?: string | null
  cancelledBy?: string | null
  cancelReason?: string | null
}

/** X/Z report figures for a register day. */
export interface CashRegisterSummary {
  session: CashSession
  from: string
  to: string
  invoiceCount: number
  totalSales: number
  /** Amount received per method (split bills counted per method). */
  salesByMethod: Record<string, number>
  /** Sales left unpaid (customer credit) in the period. */
  creditSales: number
  /** Customer due collected in cash (delivery collections not included; see deliveryCash). */
  dueCollectedCash: number
  /** Cash collected on delivery of orders. Days closed before this was recorded have it inside dueCollectedCash. */
  deliveryCash?: number
  /** Dues and delivery money collected by other methods (UPI, card, cheque), per method. */
  collectedByMethod?: Record<string, number>
  /** Cash moved from the drawer to the safe (cash out with the reason "Safe drop"); not in cashOut. */
  safeDrops?: number
  /** The same hours a week earlier, to compare. */
  lastWeek?: { from: string; to: string; invoiceCount: number; totalSales: number }
  /** Sales per hour of the day (local time), only hours with bills. Missing on days closed before it was recorded. */
  salesByHour?: Array<{ hour: number; bills: number; total: number }>
  /** This period's delivery bills not yet paid (order packed or out for delivery). */
  deliveryAwaiting?: { count: number; amount: number }
  returnsCount: number
  returnsTotal: number
  cashRefunds: number
  /** Suppliers paid in cash from the drawer. */
  supplierPaymentsCash?: number
  /** Gift vouchers sold for cash. */
  voucherSalesCash?: number
  cashIn: number
  cashOut: number
  /** Items taken off bills after scanning: removals (a cleared bill counts once) and value, per cashier. */
  voidsCount?: number
  voidsValue?: number
  voidsByCashier?: Array<{ cashier: string; count: number; value: number }>
  /** Bills, items and time per bill for each cashier (bills timed from the first item). */
  cashierSpeed?: CashierSpeed[]
  movements: CashMovement[]
  /** Spot checks and hand-overs during the day. */
  counts?: CashCount[]
  /** Times the drawer was opened without a sale. */
  drawerOpens?: DrawerOpen[]
  /** Who has the drawer now (opened by, or the last hand-over). */
  holder?: string | null
  /** opening + cash sales + cash due collected + vouchers sold for cash − cash refunds − suppliers paid in cash + cash in − cash out */
  expectedCash: number
  countedCash?: number | null
  /** counted − expected (negative = short). */
  difference?: number | null
}

/** An automatic offer applied at the till. */
/**
 * percent / flat / buy_get: on one product or category.
 * qty_price: buyQty units for ₹value ("3 for ₹100").
 * bill: ₹value off a bill of at least ₹minSpend.
 * combo: the products in `items` bought together for ₹value.
 * buy_other: buy buyQty of the product, get getQty of getProductId at value% off (100 = free).
 * near_expiry: value% off stock that expires within expiryDays (a product, a category, or everything).
 */
export type OfferKind = 'percent' | 'flat' | 'buy_get' | 'qty_price' | 'bill' | 'combo' | 'buy_other' | 'near_expiry'

/** One product in a combo, and how many of it make one combo. */
export interface OfferItem {
  productId: number
  quantity: number
  productName?: string | null
}

export interface Offer {
  id: number
  name: string
  /** percent: value% off; flat: ₹value off each unit; buy_get: buy buyQty, get getQty free. */
  kind: OfferKind
  /** The product it applies to, or */
  productId?: number | null
  /** every product in this category. */
  categoryId?: number | null
  value: number
  buyQty: number
  getQty: number
  /** First and last day (YYYY-MM-DD); empty = no limit. */
  startDate?: string | null
  endDate?: string | null
  active: boolean
  /** Limits (null = none): units at the offer price on one bill, units over all bills, rupees of discount over all bills. */
  maxPerBill?: number | null
  maxTotal?: number | null
  budget?: number | null
  /** False: not with a typed-in discount, a bill discount or loyalty points on the same bill. Default true. */
  combinable?: boolean
  /** buy_other: the product given free or cheaper. */
  getProductId?: number | null
  getProductName?: string | null
  /** bill: the least the bill must come to (after item offers). */
  minSpend?: number | null
  /** combo: the products in it. */
  items?: OfferItem[]
  /** near_expiry: stock expiring within this many days (0 = today). */
  expiryDays?: number | null
  /** Days of the week it runs (0 = Sunday … 6 = Saturday); empty or missing = every day. */
  days?: number[] | null
  /** Hours it runs each day ("HH:MM", local); both empty = all day. An end before the start runs past midnight. */
  startTime?: string | null
  endTime?: string | null
  /** Only for named customers (members), not walk-in. */
  membersOnly?: boolean
  /** Use so far, from bills that are not cancelled: units covered, discount given, number of bills. */
  usedUnits?: number
  usedDiscount?: number
  bills?: number
  /** Discount given this month (local), from getOffers. */
  monthDiscount?: number
  productName?: string | null
  categoryName?: string | null
  createdAt?: string
}

/** How an offer did (Offers page). Money in rupees; days are local YYYY-MM-DD. */
export interface OfferResults {
  offerId: number
  /** Bills with the offer, units sold on those lines, units at the offer price (or free), sales after discount, discount given. */
  bills: number
  unitsSold: number
  offerUnits: number
  sales: number
  discount: number
  /** Sales minus purchase price on the offer lines; null when too few lines have a purchase price. */
  profit: number | null
  firstDay: string | null
  lastDay: string | null
  /** Everything the offer covers (with or without the offer), during the offer and over as many days just before it. */
  during: { from: string; to: string; days: number; quantity: number; sales: number } | null
  before: { from: string; to: string; days: number; quantity: number; sales: number } | null
  /** Each local day from before.from to during.to: sales of what the offer covers, and the discount this offer gave. */
  daily?: Array<{ day: string; sales: number; discount: number }>
}

/** A batch that has expired or will expire soon, with the quantity estimated still in stock. */
export interface ExpiryReportRow {
  productId: number
  productName: string
  batchNo: string
  expiryDate: string
  daysLeft: number
  /** Estimated from stock (newest purchases are assumed to be on the shelf, oldest sold first). */
  quantityLeft: number
  unit: string
  supplierName: string
  purchaseDate: string
  /** Quantity left × purchase price. */
  valueAtCost: number
}

export interface LoyaltyEntry {
  id: number
  customerId: number
  invoiceId?: number | null
  invoiceNumber?: string | null
  returnId?: number | null
  points: number
  kind: 'earn' | 'redeem' | 'reverse' | 'return' | 'adjust'
  note?: string | null
  createdAt: string
}

/** What the shop owes a supplier: opening balance + purchases − payments. */
/** Categories page: one category's figures over the chosen period. */
export interface CategoryStats {
  categoryId: number
  products: number
  activeProducts: number
  lowStock: number
  /** Stock on hand at purchase price. */
  stockValue: number
  gstSlabs: number[]
  hsnCodes: string[]
  sales: number
  /** Estimated: sales minus today's purchase price of what was sold. */
  profit: number
  marginPercent: number | null
}

/** Products page: one product's sales over the chosen period. */
/** Customers page side panel. */
export interface CustomerDetail {
  customerId: number
  bills: number
  spent: number
  averageBill: number
  firstVisit: string | null
  lastVisit: string | null
  /** Bills and spending in the last 90 days. */
  bills90: number
  spent90: number
  /** Spending in each of the last 6 months, oldest first ("YYYY-MM"). */
  monthly: Array<{ month: string; spent: number }>
  /** What they buy most often in the last year. */
  topItems: Array<{ productId: number; name: string; unit: string; bills: number; quantity: number; spent: number }>
  recentBills: Array<{ id: number; invoiceNumber: string; date: string; total: number; due: number; paymentMethod: string }>
  payments: Array<{ date: string; amount: number; method: string }>
  usualPayment: string | null
}

/** Products page side panel: recent purchases and stock movements of one product. */
export interface ProductDetail {
  productId: number
  /** Newest first, at most 8. */
  purchases: Array<{ date: string; supplierName: string | null; quantity: number; cost: number; batchNo: string | null; expiryDate: string | null }>
  /** Newest first, at most 10. */
  movements: Array<{ at: string; change: number; type: string; reason: string | null }>
  /** Main supplier first, then the other suppliers, with the last cost paid to each (null = not bought from them yet). */
  suppliers: Array<{ supplierId: number; name: string; main: boolean; phone: string | null; active: boolean; lastCost: number | null; lastDate: string | null }>
}

export interface ProductSalesStats {
  productId: number
  quantity: number
  sales: number
  /** YYYY-MM-DD of the last bill it was on (any time), or null. */
  lastSold: string | null
  /** Quantity sold in each of the last 8 weeks, oldest first. */
  weekly: number[]
  /** Quantity sold on each day of the period, oldest first (today last). */
  daily: number[]
}

export interface SupplierBalance {
  supplierId: number
  name: string
  phone?: string | null
  active: boolean
  openingBalance: number
  purchased: number
  paid: number
  /** Goods sent back for credit (taken off what is owed). */
  returned?: number
  balance: number
  lastPurchase?: string | null
  lastPayment?: string | null
}

/** Supplier side panel: one product bought from the supplier. */
export interface SupplierProduct {
  productId: number
  name: string
  unit: string
  stockQty: number
  /** The product's purchase price today. */
  currentCost: number
  /** Cost on the last purchase from this supplier (null if never bought from them, only set as their usual supplier). */
  lastCost: number | null
  lastDate: string | null
  previousCost: number | null
  times: number
  /** Tagged on the product as its main supplier, as an other supplier, or not tagged (only bought from them). */
  link: 'main' | 'other' | null
}

/** Suppliers page: a balance with the purchase figures around it. */
export interface SupplierOverview extends SupplierBalance {
  purchases: number
  /** Products whose usual supplier is this one. */
  products: number
  /** Bought in the period asked for (30 days by default). */
  boughtInPeriod: number
  lastPurchaseDate: string | null
  lastPurchaseRef: string | null
  /** Date (YYYY-MM-DD) of the oldest bill not fully paid, 'opening' for the opening balance, null when nothing is owed. */
  oldestUnpaid: string | 'opening' | null
}

export interface SupplierPayment {
  id: number
  supplierId: number
  supplierName?: string
  /** Set when paid together with a purchase. */
  purchaseId?: number | null
  amount: number
  method: string
  reference?: string | null
  notes?: string | null
  paidAt: string
  createdBy?: string | null
}

export interface SupplierStatementEntry {
  /** return = goods sent back for credit. */
  kind: 'opening' | 'purchase' | 'payment' | 'return'
  id: number
  date: string
  reference: string
  /** Amount of the supplier's bill (adds to what is owed). */
  billed: number
  /** Amount paid, or the value of goods sent back (reduces what is owed). */
  paid: number
  /** Owed after this entry. */
  balance: number
  /** Payments only: made with a purchase (removed by deleting that purchase, not here). */
  withPurchase?: boolean
}

/** A delivery day: a date the shop delivers on, with an optional limit and the orders booked for it. */
export interface DeliveryDay {
  date: string
  maxOrders: number | null
  note: string
  /** Orders booked for the day (not cancelled). */
  orderCount: number
}

/** A time of day orders can be delivered in, with its own order limit (0 = no limit). */
export interface DeliverySlot {
  name: string
  maxOrders: number
}

/** A slot on one day, with the orders already booked in it. */
export interface DeliverySlotUse extends DeliverySlot {
  booked: number
}

/** A complaint about a delivered order, with any money given back (a credit note). */
export interface DeliveryComplaint {
  id: number
  orderId: number
  orderNumber: string
  customerName: string
  kind: string
  note: string
  amount: number
  returnNumber: string | null
  createdBy: string
  createdAt: string
}

export interface DeliveryComplaintInput {
  orderId: number
  kind: string
  note?: string
  /** Items the complaint is about (from the bill); with refundMethod, their value is given back. */
  lines?: Array<{ invoiceItemId: number; quantity: number }>
  /** 'cash' | 'upi', or empty for no money back (e.g. sent again with the next order). */
  refundMethod?: string | null
}

/** A customer who used to order regularly and has not for a while. */
export interface LapsedCustomer {
  customerId: number
  name: string
  phone: string
  area: string
  orders: number
  /** Their usual number of days between orders. */
  usualGapDays: number
  lastDate: string
  daysSince: number
  /** When we last messaged them to check on them (null = never). */
  checkedInAt: string | null
}

export interface DeliveryOrderItem {
  id: number
  productId: number
  productName: string
  unit: string
  quantity: number
  /** Price when the order was taken (the bill uses the price when it is made). */
  unitPrice: number
  note: string
  /** Stock now, and how much of it is held for orders not yet billed (all orders). */
  stockQty: number
  reservedQty: number
  /** A custom item (not from the product list): its price is the one on the order. */
  custom: boolean
  gstSlab: number
  /** What went in the bag (set when the bill is made; null before). */
  packedQty: number | null
  /** Packed in place of this product (a substitute added at packing); null for items ordered. */
  substituteFor: number | null
}

export interface DeliveryOrder {
  /** WhatsApp messages already sent, comma separated (see parseNotified). */
  notified: string
  id: number
  orderNumber: string
  customerId: number
  customerName: string
  phone: string
  address: string
  notes: string
  source: 'phone' | 'whatsapp' | 'walkin' | 'other'
  deliveryDate: string
  status: 'pending' | 'packed' | 'out' | 'delivered' | 'cancelled'
  paymentMode: 'cod' | 'upi' | 'payfirst' | 'prepaid' | 'account'
  /** Items at the prices when the order was taken (before the bill is made). */
  estimatedTotal: number
  itemCount: number
  invoiceId: number | null
  invoiceNumber: string | null
  billTotal: number | null
  /** Left to collect on the bill when it was made. */
  billDue: number | null
  deliveryCharge: number
  deliveredBy: string
  sentOutAt: string | null
  deliveredAt: string | null
  collectedAmount: number
  collectedMethod: string | null
  attempts: number
  /** Delivery area (street / locality). */
  area: string
  /** Why the last delivery attempt failed ('' when none). */
  failReason: string
  /** The customer's standing delivery notes (gate code, landmark…). */
  deliveryNotes: string
  /** The customer's map location (Google Maps link; '' when not set). */
  location: string
  /** The customer's saved address the order goes to (null: pick-up, or an order from before addresses were kept). */
  addressId: number | null
  /** Made from this standing order (null when taken by hand). */
  standingId: number | null
  /** 1 = the customer collects it at the shop (no delivery charge). */
  pickup: number
  /** Time of day to deliver ('' = any time). */
  slot: string
  /** Place in the delivery person's round (set when sent out). */
  stopNo: number | null
  /** Complaints recorded on this order. */
  complaints: number
  cancelReason: string
  createdBy: string
  createdAt: string
  items?: DeliveryOrderItem[]
}

export interface DeliveryOrderInput {
  customerId: number
  phone?: string
  address?: string
  notes?: string
  /** Delivery area; also kept on the customer for next time. */
  area?: string
  /** The customer's standing delivery notes; saved on the customer. */
  deliveryNotes?: string
  /** The customer's map location (Google Maps link or "lat, long"); saved on the customer. undefined = keep. */
  location?: string
  /** The saved address chosen for the order (see shared/customerAddress); none = typed fresh. */
  addressId?: number | null
  /** The typed address is another place: keep the chosen address as it is and save this one too. */
  newAddress?: boolean
  /** Time of day (one of the delivery slots; empty = any time). */
  slot?: string
  source: string
  deliveryDate: string
  paymentMode: string
  /** The customer collects it at the shop: no address needed, no delivery charge. */
  pickup?: boolean
  /**
   * A product from the list, or a custom item: productId 0 with customName, unitPrice
   * and gstSlab (a custom line already saved keeps its productId and sends its price again).
   */
  items: Array<{ productId: number; quantity: number; note?: string; customName?: string; unitPrice?: number; gstSlab?: number }>
}

/** A person who delivers orders. */
export interface DeliveryStaff {
  id: number
  name: string
  phone: string
  active: boolean
}

/** Delivered orders of one person whose cash is not handed over yet. */
export interface HandoverDue {
  deliveredBy: string
  orderCount: number
  expectedCash: number
  upiTotal: number
}

/** Cash a delivery person handed over; difference < 0 = short. */
export interface DeliveryHandover {
  id: number
  deliveredBy: string
  orderCount: number
  expectedCash: number
  handedCash: number
  difference: number
  upiTotal: number
  notes: string
  settledBy: string
  createdAt: string
}

/** Delivery charge and cut-off settings (see shared/delivery.ts). */
export interface DeliverySettings {
  cutoff: string
  charge: number
  freeAbove: number
  chargeGst: number
  /** Order limit for a newly opened delivery day; 0 = no limit. */
  defaultLimit: number
  /** The shop's UPI ID (e.g. shop@okbank) for the pay QR on delivery slips; '' = no QR. */
  upiId: string
  /** Name shown in the customer's UPI app. */
  upiName: string
  /** Smallest order value delivered (₹; a warning only, 0 = none). */
  minOrder: number
  /** Warn when a delivery person holds more cash than this (₹; 0 = no warning). */
  staffCashLimit: number
  /** Warn when today's orders are still not packed at this time ("HH:MM"; '' = no warning). */
  packBy: string
  /** Warn when an order has been out for delivery longer than this (hours; 0 = no warning). */
  lateOutHours: number
}

/** One line of the picking list: everything to take off the shelves for a delivery day. */
export interface PickingLine {
  productId: number
  productName: string
  unit: string
  shelf: string
  quantity: number
  orders: number
  stockQty: number
}

/** An order repeated every N days (e.g. milk every Tuesday), made automatically on open delivery days. */
export interface StandingOrder {
  id: number
  customerId: number
  customerName: string
  /** 'every' (every N days), 'weekdays' or 'monthly': see shared/standingSchedule. */
  kind: 'every' | 'weekdays' | 'monthly'
  everyDays: number
  /** weekdays: 0 = Sunday … 6 = Saturday. */
  weekdays: number[]
  /** monthly: 1 to 31. */
  monthDay: number
  /** The last day an order may be due; null = no end date. */
  endDate: string | null
  /** Orders still to be made; null = no limit. */
  timesLeft: number | null
  /** Collected at the shop instead of delivered. */
  pickup: boolean
  /** The order made from it that is still coming (not delivered or cancelled), for a reminder. */
  upcoming: { id: number; orderNumber: string; deliveryDate: string; status: string; reminded: boolean } | null
  /** When the next order is due ("YYYY-MM-DD"). */
  nextDate: string
  paymentMode: string
  /** Delivered to (from the order it was made from). */
  address: string
  phone: string
  area: string
  notes: string
  active: boolean
  /** What happened last time an order was due (made, or why not). */
  lastResult: string
  items: Array<{ productId: number; productName: string; unit: string; quantity: number; price: number; active: boolean }>
}

/** Delivery report for a date range. */
export interface DeliveryReport {
  from: string
  to: string
  days: Array<{ date: string; orders: number; value: number; delivered: number; failedTries: number; cancelled: number }>
  totals: { orders: number; value: number; delivered: number; failedTries: number; cancelled: number }
  staff: Array<{
    name: string
    delivered: number
    cash: number
    upi: number
    handedOver: number
    shortage: number
    /** More cash handed over than expected, over the period. */
    excess: number
    holding: number
    /** Days with at least one delivery. */
    days: number
    /** Typical minutes from sent out to delivered (the middle value), null when not known. */
    medianMinutes: number | null
    /** Tries that failed while this person had the order. */
    failedTries: number
  }>
  customers: Array<{ customerId: number; name: string; orders: number; value: number }>
  /** Complaints recorded in the period, by kind, with the money given back. */
  complaints: Array<{ kind: string; count: number; amount: number }>
}

/** Where a dashboard alert's button goes (an app tab). */
export type DashboardTarget = 'orders' | 'stock' | 'reports' | 'customers' | 'suppliers' | 'held-bills' | 'register' | 'backup' | 'sales' | 'employees'

export interface DashboardAlert {
  key: string
  /** high = act now, medium = today, info = when there is time. */
  level: 'high' | 'medium' | 'info'
  title: string
  detail: string
  /** No target: the user cannot open the page (e.g. a cashier and stock); the detail says whom to tell. */
  target?: DashboardTarget
  action?: string
}

/** Everything the dashboard shows, in one call. Money and trend parts are for managers only. */
export interface DashboardOverview {
  generatedAt: string
  today: {
    date: string
    sales: number
    bills: number
    /** Sales on the same weekday last week, up to the same time of day. */
    lastWeekSameTime: number
    cash: number
    upi: number
    /** Card, credit and other methods. */
    other: number
    returnsCount: number
    returnsTotal: number
    deliverySales: number
    deliveryBills: number
    /** Item lines on today's bills (for "items a bill"). */
    itemLines: number
    /** Sales in each local hour today (24 numbers), and on the same weekday last week. */
    hourly: number[]
    lastWeekHourly: number[]
  }
  register: { open: boolean; openedBy?: string; openingCash?: number; expectedCash?: number }
  alerts: DashboardAlert[]
  delivery: {
    date: string
    pending: number
    packed: number
    out: number
    delivered: number
    toCollect: number
    holders: Array<{ name: string; holding: number; overLimit: boolean }>
    cashLimit: number
    regularNextWeek: number
    nextDay: string | null
    cutoff: string
  }
  recentBills: Array<{ id: number; invoiceNumber: string; invoiceDate: string; customerName: string | null; paymentMethod: string; totalAmount: number; status: string }>
  /** Best sellers of the last 7 days and of today (by amount). */
  topProducts: Array<{ productId: number; name: string; amount: number; quantity: number; unit: string }>
  topToday: Array<{ productId: number; name: string; amount: number; quantity: number; unit: string }>
  /** Managers only. */
  trend?: {
    days: number
    points: Array<{ date: string; store: number; delivery: number; bills: number }>
    total: number
    bills: number
    previousTotal: number
    /** Daily totals of the period before, oldest first (same length as points). */
    previousPoints: number[]
    best: { date: string; total: number } | null
  }
  /** Managers only. */
  money?: { customerDues: number; customersOwing: number; supplierDues: number; suppliersOwed: number; purchases30: number }
}

/** Products page: one product that needs ordering, with what to order and from whom. */
export interface ReorderSuggestion {
  productId: number
  name: string
  unit: string
  stockQty: number
  lowLevel: number
  /** Quantity sold in the last 30 days. */
  sold30: number
  reason: 'flagged' | 'out' | 'low' | 'running-out'
  suggestedQty: number
  /** Expected sales over the next 14 days (weekdays, seasons and last year counted). */
  expected: number
  /** Why the expected sales differ from the plain 30-day rate: "Onam: +40%", "Saturdays sell 30% more". */
  notes: string[]
  /** When a cashier marked the shelf empty (open flag), else null. */
  flaggedAt: string | null
  flaggedBy: string | null
  supplierId: number | null
  supplierName: string | null
  supplierPhone: string | null
  lastCost: number | null
  /** Other active suppliers of the product, to order from instead. */
  otherSuppliers: Array<{ id: number; name: string; phone: string | null }>
}

/** Customers page: visits and payment habit worked out from bills and payments. */
export interface CustomerHabits {
  customerId: number
  firstVisit: string | null
  /** Bills in the last 90 days. */
  visits90: number
  habit: import('./customerType').PaymentHabit | null
}

/** Suppliers page: a purchase whose cost differs from the product's previous purchase. */
export interface SupplierPriceChange {
  productId: number
  productName: string
  unit: string
  supplierId: number | null
  supplierName: string | null
  date: string
  cost: number
  previousCost: number
  previousSupplierName: string | null
  pct: number
}

/** A gift voucher (Offers page; spent at the till as a payment). */
export interface Voucher {
  id: number
  code: string
  amount: number
  balance: number
  paidMethod: string
  customerId: number | null
  customerName?: string | null
  expiresOn: string | null
  note: string | null
  status: string
  voidReason?: string | null
  createdBy: string | null
  createdAt: string
  /** How many bills it was used on. */
  uses?: number
}

// ---------- Employees ----------

export const EMPLOYEE_JOBS = ['cashier', 'packer', 'delivery', 'helper', 'manager', 'other'] as const
export type EmployeeJob = (typeof EMPLOYEE_JOBS)[number]

/** Who a new login is for: someone already on the Employees page, a new employee, or the owner (not staff). */
export type LoginFor =
  | { kind: 'employee'; employeeId: number }
  | { kind: 'new'; job: EmployeeJob }
  | { kind: 'owner' }

/** A person who works at the shop, with or without a login. */
export interface Employee {
  id: number
  name: string
  phone: string
  /** Main job: used for pay, reports and the scorecard. */
  job: EmployeeJob
  /** Other jobs they also work in (never the main job). */
  otherJobs: EmployeeJob[]
  /** Delivers orders (main or other job is Delivery; shown in the delivery staff list). */
  delivers: boolean
  joinedOn: string | null
  emergencyContact: string
  /** Expected start and end of their day ('09:00'); '' = not set (no late / early marks). */
  shiftStart: string
  shiftEnd: string
  notes: string
  active: boolean
  leftOn: string | null
  /** Their login, if they have one. */
  userId: number | null
  username: string | null
  role: UserRole | null
  /** Extra permissions on their login. */
  permissions: string[]
  /** A PIN is set for clocking in. */
  hasPin: boolean
  /** Clocked in now (since this time), or null. */
  clockedInAt: string | null
  /** Advances not yet paid back. */
  advanceDue: number
  /** Pay: a fixed monthly salary, or a wage per day worked. Hidden (0) from logins that are not Manager or Admin. */
  payType: PayType
  payRate: number
  /** Per hour beyond the planned shift; 0 = no overtime pay. */
  overtimeRate: number
  /** Paid and sick leave days allowed each calendar year. */
  leavePerYear: number
  /** Their customer account for staff purchases on credit, if opened. */
  customerId: number | null
  /** What they owe on that account (taken from the salary). */
  purchasesDue: number
  /** A small photo (a JPEG data URL), or '' for initials. */
  photo: string
  /** ID proof: its kind ('aadhaar', 'voter', 'licence', 'pan', 'other' or '') and number. Hidden ('') from logins that are not Manager or Admin. */
  idType: string
  idNumber: string
  /** Monthly target on their main work (sales in rupees, deliveries or orders packed); 0 = none. */
  targetGoal: number
  /** Added to the salary of a month in which the target is met. Hidden (0) like pay. */
  targetIncentive: number
}

export const ID_TYPES = ['aadhaar', 'voter', 'licence', 'pan', 'other'] as const

/** Rules the salary sheet applies by itself. */
export interface StaffPayRules {
  /** This many late days in a month cost one cut; 0 = no cut for coming late. */
  lateEvery: number
  /** Days of pay in one cut: 0.5 or 1. */
  cutDays: number
}

/** A bonus given to someone for a month (Onam, Christmas); paid with that month's salary. */
export interface StaffBonus {
  id: number
  month: string
  employeeId: number
  employeeName: string
  name: string
  amount: number
  createdBy: string
  createdAt: string
}

/** A paper kept with the person (ID proof, joining form): the file itself stays in the database. */
export interface StaffDocument {
  id: number
  employeeId: number
  name: string
  mime: string
  size: number
  createdAt: string
}

/** Progress on a month's target. */
export interface SalaryTarget {
  unit: 'sales' | 'delivered' | 'packed'
  goal: number
  done: number
  /** What meeting it adds to the salary. */
  offered: number
}

/** One month of attendance, a letter per person and day, for the printed register. */
export interface AttendanceRegister {
  month: string
  days: string[]
  holidays: Record<string, string>
  rows: Array<{
    employeeId: number
    name: string
    job: EmployeeJob
    /** P present, L came late, A absent (rostered, no clock-in), PL paid leave, SL sick leave, UL unpaid leave, H shop holiday, O day off, '' nothing to mark. */
    marks: string[]
    present: number
    late: number
    absent: number
    leave: number
    hours: number
  }>
}

export interface EmployeeInput {
  id?: number | null
  name: string
  phone?: string
  job: string
  /** Other jobs they also work in; left out = keep the saved ones. */
  otherJobs?: string[]
  /** Older callers: Delivers orders (same as Delivery in otherJobs). */
  delivers?: boolean
  joinedOn?: string | null
  emergencyContact?: string
  shiftStart?: string
  shiftEnd?: string
  notes?: string
  active?: boolean
  payType?: string
  payRate?: number
  overtimeRate?: number
  leavePerYear?: number
}

export interface AttendanceRecord {
  id: number
  employeeId: number
  employeeName: string
  clockIn: string
  clockOut: string | null
  /** 'pin' (clocked by the person) or 'manager' (entered or corrected). */
  source: string
  note: string
  editedBy: string
  /** Still open from an earlier day: the clock-out was forgotten. */
  missingOut: boolean
  /** Minutes worked (closed records only). */
  minutes: number | null
  late: boolean
  leftEarly: boolean
}

export interface AdvanceEntry {
  id: number
  employeeId: number
  employeeName: string
  /** 'advance' (given), 'repaid' (paid back), 'deducted' (taken from salary). */
  kind: 'advance' | 'repaid' | 'deducted'
  amount: number
  /** cash (from or into the drawer), upi, bank, salary. */
  method: string
  note: string
  createdBy: string
  createdAt: string
  /** What they still owe after this entry. */
  balance: number
}

/** One person's figures for a period. */
export interface EmployeeScore {
  employeeId: number
  name: string
  job: EmployeeJob
  daysPresent: number
  hoursWorked: number
  lateDays: number
  missingClockOuts: number
  /** Till work (people with a login). */
  bills: number
  sales: number
  discounts: number
  voids: number
  voidValue: number
  returns: number
  returnValue: number
  cashShort: number
  cashOver: number
  /** Delivery orders billed (packed) by them. */
  packed: number
  /** Deliveries (people who deliver). */
  delivered: number
  failedTries: number
  deliveryShort: number
  complaints: number
  advanceDue: number
  /** Bills they made that were later cancelled. */
  cancelledBills: number
  /** Days they closed the register more than ₹50 short. */
  shortDays: number
  /** Unusual against the others, in words ('' = nothing stands out). */
  flags: string[]
}

/** Something unusual about one person in the last 30 days, until a manager has looked into it. */
export interface StaffAlert {
  /** Stays the same for the same person and kind of problem. */
  key: string
  employeeId: number
  name: string
  kind: 'voids' | 'discounts' | 'returns' | 'cancelled' | 'cash-short' | 'short-days' | 'failed-deliveries' | 'delivery-short' | 'late' | 'clock-out'
  text: string
  level: 'high' | 'medium'
}

/** What is still open for someone about to leave. */
export interface LeavingCheck {
  employeeId: number
  name: string
  login: { username: string; role: UserRole } | null
  advanceDue: number
  purchasesDue: number
  /** Months worked but not paid (this month and last), with the pay worked out so far. */
  unpaidSalary: Array<{ month: string; pay: number }>
  leaveLeft: number
  /** Orders still out for delivery, or waiting, in their name. */
  openOrders: number
  /** Roster days planned after the leaving day. */
  rosterDaysAfter: number
}

export const PAY_TYPES = ['monthly', 'daily'] as const
export type PayType = (typeof PAY_TYPES)[number]

/** A shift used in the weekly roster ('07:00'–'14:00'). */
export interface Shift {
  id: number
  name: string
  start: string
  end: string
  active: boolean
}

/** One week of the roster: who works which shift each day. */
export interface RosterWeek {
  /** Monday, then the six days after it. */
  days: string[]
  shifts: Shift[]
  rows: Array<{
    employeeId: number
    name: string
    job: EmployeeJob
    otherJobs: EmployeeJob[]
    /** Per day: a shift id, 'off', 'leave' (approved leave), or null (not planned). */
    cells: Array<number | 'off' | 'leave' | null>
  }>
  /** Shop holidays in the week, by day. */
  holidays: Record<string, string>
  /** Problems, e.g. "Tue 9 Dec, Evening: nobody on the till". */
  warnings: string[]
  /** People on leave in the week, with who of the same job is free that day. */
  cover: Array<{
    day: string
    employeeId: number
    name: string
    job: EmployeeJob
    /** The shift to fill: theirs if one was planned, else the first shift in use (null = no shifts). */
    shiftId: number | null
    /** Others of the same job already on a shift that day. */
    working: number
    candidates: Array<{ employeeId: number; name: string }>
  }>
}

export const LEAVE_KINDS = ['paid', 'sick', 'unpaid'] as const
export type LeaveKind = (typeof LEAVE_KINDS)[number]

export interface LeaveEntry {
  id: number
  employeeId: number
  employeeName: string
  fromDay: string
  toDay: string
  kind: LeaveKind
  /** Days counted (shop holidays in the period are not counted). */
  days: number
  note: string
  createdBy: string
  createdAt: string
}

export interface LeaveBalance {
  employeeId: number
  name: string
  allowed: number
  /** Paid and sick leave taken in the year. */
  taken: number
  left: number
  unpaid: number
}

export interface Holiday {
  day: string
  name: string
}

/** One person's line on the monthly salary sheet. */
export interface SalaryLine {
  employeeId: number
  name: string
  job: EmployeeJob
  payType: PayType
  payRate: number
  /** Days they were employed in the month. */
  employedDays: number
  daysPresent: number
  paidLeave: number
  unpaidLeave: number
  holidays: number
  /** Rostered work days with no clock-in and no leave (so far). */
  absent: number
  overtimeHours: number
  basePay: number
  overtimePay: number
  advanceDue: number
  purchasesDue: number
  /** Days they came late in the month, and what the late rule takes off for them. */
  lateDays: number
  lateCutDays: number
  lateCut: number
  /** Bonuses given for this month (bonus run), and their names. */
  runBonus: number
  bonusNames: string[]
  /** Their target for the month, if one is set, and the incentive earned so far (0 until it is met). */
  target: SalaryTarget | null
  incentive: number
  /** Saved payment, if this month is paid. */
  paid: SalaryPayment | null
}

export interface SalaryPayment {
  id: number
  month: string
  employeeId: number
  employeeName: string
  basePay: number
  overtimePay: number
  bonus: number
  advanceDeducted: number
  purchasesDeducted: number
  otherDeducted: number
  /** Taken off by the late rule, the target incentive and the bonus-run amount (0 on months paid before these existed). */
  lateCut: number
  incentive: number
  runBonus: number
  net: number
  method: string
  note: string
  createdBy: string
  createdAt: string
}

export interface SalaryPayInput {
  month: string
  employeeId: number
  bonus?: number
  advanceDeducted?: number
  purchasesDeducted?: number
  otherDeducted?: number
  method: string
  note?: string
}

/** Someone who can take over the till with their PIN (lock screen). */
export interface SwitchPerson {
  employeeId: number
  name: string
  username: string
}
