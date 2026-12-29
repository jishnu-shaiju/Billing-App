/**
 * Extra permissions an Admin can give one person on top of their role, so a
 * Cashier can, say, do returns without being made a Manager. Each one opens a
 * set of Manager-level channels (and the tabs that use them). Admin-only
 * actions (settings, users, backup, deleting bills) are never given this way.
 */

export const STAFF_PERMISSIONS = [
  {
    key: 'returns',
    label: 'Returns and refunds',
    description: 'Take items back, give credit notes and refunds, exchanges at the till, money back on delivery complaints.',
    channels: ['returns:create', 'returns:createWithoutBill', 'returns:exchangeCredit'],
    tabs: [],
  },
  {
    key: 'approve',
    label: 'Approve for others',
    description: 'Approve big discounts, large removals from a bill, sales on credit over the limit and cash register differences.',
    channels: [],
    tabs: [],
  },
  {
    key: 'reports',
    label: 'See reports',
    description: 'Reports, cash register history and summaries, removed items, delivery report.',
    channels: [
      'reports:getB2bInvoices', 'reports:getCustomerSales', 'reports:getDetailed', 'reports:drill', 'reports:filterOptions', 'reports:getExpiry', 'reports:getGst', 'reports:gstPack', 'reports:tallyData', 'reports:getHsnSummary',
      'reports:getLowStock', 'reports:getPaymentMode', 'reports:getProductSales', 'reports:getPurchases', 'reports:getSales', 'reports:print', 'reports:run', 'reports:savePdf',
      'reports:getSalesReturns', 'reports:getStockValuation',
      'reports:savedList', 'reports:savedSave', 'reports:savedDelete', 'reports:savedRun', 'reports:chooseFolder', 'reports:aiExportAdd', 'reports:aiExportList', 'reports:aiExportGet', 'reports:aiExportDelete', 'reports:getSupplierBalances', 'reports:getSupplierPayments',
      'register:getHistory', 'register:getSummary', 'register:cashMovementReport', 'register:shortages', 'register:budgets', 'register:safe', 'sales:getVoids', 'orders:getReport',
    ],
    tabs: ['reports'],
  },
  {
    key: 'products',
    label: 'Products and prices',
    description: 'Change products, prices, photos and categories; print labels. (Deleting and merging stay with Managers.)',
    channels: [
      'products:update', 'products:setPrice', 'products:setPhoto', 'products:printLabels', 'products:labelPrinters', 'products:detail', 'products:priceListPreview',
      'products:salesStats', 'products:bulkUpdate', 'products:deactivate',
      'categories:create', 'categories:update', 'categories:assignProducts', 'categories:moveProducts', 'categories:stats',
      'categories:monthly', 'categories:setDefaults', 'categories:setTax', 'categories:setTillLayout', 'categories:deleteEmpty',
    ],
    tabs: ['products', 'categories'],
  },
  {
    key: 'stock',
    label: 'Stock and purchases',
    description: 'Count and correct stock, reorder list, enter purchase bills.',
    channels: ['stock:adjust', 'stock:update', 'stock:saveEdits', 'stock:reorderSuggestions', 'seasons:getAll', 'seasons:save', 'seasons:delete', 'stock:wastage', 'repacks:recent', 'repacks:create', 'repacks:undo', 'stock:resolveShelfFlags', 'purchases:create', 'purchases:billNames', 'purchases:rememberBillNames'],
    tabs: ['stock', 'purchases'],
  },
  {
    key: 'suppliers',
    label: 'Suppliers',
    description: 'Supplier details, statements, payments and orders. (Deleting and merging stay with Managers.)',
    channels: [
      'suppliers:create', 'suppliers:update', 'suppliers:bulkUpdate', 'suppliers:getBalances', 'suppliers:getStatement', 'suppliers:overview',
      'suppliers:priceChanges', 'suppliers:products', 'suppliers:recordPayment', 'suppliers:scores', 'suppliers:sendOrder', 'suppliers:setOpeningBalance',
    ],
    tabs: ['suppliers'],
  },
  {
    key: 'customers',
    label: 'Edit customers',
    description: 'Change customer details, print cards, send due reminders. (Deleting and merging stay with Managers.)',
    channels: ['customers:update', 'customers:removeAddress', 'customers:bulkUpdate', 'customers:printCards', 'customers:sendReminder', 'customers:setTerms', 'customers:sendDuesReminder'],
    tabs: [],
  },
  {
    key: 'offers',
    label: 'Offers and vouchers',
    description: 'Create and change offers; issue, print and cancel gift vouchers.',
    channels: ['offers:create', 'offers:delete', 'offers:getAll', 'offers:results', 'offers:update', 'vouchers:issue', 'vouchers:list', 'vouchers:print', 'vouchers:void'],
    tabs: ['offers'],
  },
  {
    key: 'delivery',
    label: 'Run deliveries',
    description: 'Open delivery days, charges, times and staff; delivery settings; undo "delivered"; regular orders.',
    channels: ['orders:setDay', 'orders:saveAreaCharges', 'orders:saveSlots', 'orders:saveStaff', 'orders:updateSettings', 'orders:undoDelivered', 'orders:deleteStanding', 'orders:getReport'],
    tabs: [],
  },
  {
    key: 'employees',
    label: 'Look after staff',
    description: 'Employees page: details, attendance corrections, roster, leave, advances, scorecard. (Pay and salary stay with Managers; logins and permissions with Admins.)',
    channels: [
      'employees:list', 'employees:save', 'employees:setPin', 'employees:scorecard', 'employees:saveExtras',
      'attendance:list', 'attendance:save', 'attendance:delete', 'attendance:printRegister', 'attendance:lastSeen', 'advances:list', 'advances:record', 'advances:run',
      'shifts:save', 'roster:get', 'roster:set', 'roster:copyWeek', 'roster:shareWhatsApp',
      'leave:list', 'leave:balances', 'leave:save', 'leave:delete', 'holidays:list', 'holidays:save', 'holidays:delete',
      'staffRequests:list', 'staffRequests:count', 'staffRequests:answer',
    ],
    tabs: ['employees'],
  },
] as const

export type StaffPermission = (typeof STAFF_PERMISSIONS)[number]['key']

export const STAFF_PERMISSION_KEYS: readonly string[] = STAFF_PERMISSIONS.map((entry) => entry.key)

/** True when one of the person's extra permissions opens this channel. */
export function permissionOpensChannel(permissions: readonly string[] | undefined, channel: string): boolean {
  if (!permissions?.length) return false
  return STAFF_PERMISSIONS.some((entry) => permissions.includes(entry.key) && (entry.channels as readonly string[]).includes(channel))
}

/** Tabs the person's extra permissions open. */
export function tabsFromPermissions(permissions: readonly string[] | undefined): string[] {
  if (!permissions?.length) return []
  return STAFF_PERMISSIONS.filter((entry) => permissions.includes(entry.key)).flatMap((entry) => [...entry.tabs])
}

/** Only known permissions, once each. */
export function cleanPermissions(input: unknown): StaffPermission[] {
  const list = Array.isArray(input) ? input.map(String) : []
  return STAFF_PERMISSION_KEYS.filter((key) => list.includes(key)) as StaffPermission[]
}
