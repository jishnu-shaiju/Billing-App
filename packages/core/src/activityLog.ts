/**
 * Activity log words for Settings > Activity: action names in plain words,
 * groups to filter by, and which actions are important enough to highlight.
 */

export type ActivityGroup = 'signin' | 'bills' | 'payments' | 'products' | 'register' | 'staff' | 'devices' | 'admin'

/** Each group is a list of exact actions or prefixes ending in ':'. */
export const ACTIVITY_GROUPS: Array<{ id: ActivityGroup; label: string; match: string[] }> = [
  { id: 'signin', label: 'Sign-ins', match: ['auth:'] },
  { id: 'bills', label: 'Bills & returns', match: ['invoices:', 'returns:', 'transactions:clearOldHeldBills', 'whatsapp:', 'orders:', 'heldBills:', 'phoneDelivery:', 'sales:'] },
  { id: 'payments', label: 'Payments', match: ['customers:recordPayment', 'customers:deletePayment', 'customers:writeOff', 'customers:undoWriteOff', 'suppliers:recordPayment', 'suppliers:deletePayment', 'transactions:collectPayment', 'upi:', 'upiPayments:'] },
  { id: 'products', label: 'Products & stock', match: ['products:', 'stock:', 'categories:', 'purchases:', 'offers:', 'phoneStock:', 'repacks:', 'supplierReturns:'] },
  { id: 'register', label: 'Cash register', match: ['register:', 'receipts:openCashDrawer'] },
  { id: 'staff', label: 'Staff & attendance', match: ['employees:', 'attendance:', 'phoneMe:', 'staffRequests:', 'staffAlerts:', 'leave:', 'holidays:', 'shifts:', 'roster:', 'salary:', 'advances:'] },
  { id: 'devices', label: 'Counters & phones', match: ['counters:', 'phoneApp:', 'phoneDisplay:'] },
  { id: 'admin', label: 'Settings, users & backup', match: ['settings:', 'users:', 'backup:', 'access:'] },
]

/** Actions that undo, remove or change something sensitive, or point to a security problem. */
export const IMPORTANT_ACTIONS: readonly string[] = [
  'invoices:cancel',
  'returns:create',
  'transactions:clearOldHeldBills',
  'customers:deletePayment',
  'suppliers:deletePayment',
  'customers:delete',
  'suppliers:delete',
  'products:delete',
  'categories:delete',
  'purchases:delete',
  'offers:delete',
  'stock:adjust',
  'settings:update',
  'users:create',
  'users:deactivate',
  'users:activate',
  'users:makeEmployee',
  'users:setNotStaff',
  'users:resetPassword',
  'users:setRole',
  'auth:loginFailed',
  'auth:approvalFailed',
  'auth:lockout',
  'auth:loginBlocked',
  'auth:unlockFailed',
  'auth:switchFailed',
  'attendance:wrongPin',
  'attendance:wrongFinger',
  'phoneMe:loginRefused',
  'counters:remove',
  'sales:void',
  'access:denied',
  'backup:import',
  'backup:importFileRejected',
  'backup:undoRestore',
  'backup:delete',
  'backup:clearTrading',
  'backup:factoryReset',
  'backup:settings',
  'backup:passwordFailed',
]

export const isImportantAction = (action: string) => IMPORTANT_ACTIONS.includes(action)

const LABELS: Record<string, string> = {
  'auth:login': 'Signed in',
  'auth:logout': 'Signed out',
  'auth:loginFailed': 'Wrong password',
  'auth:lockout': 'Locked out (too many wrong passwords)',
  'auth:loginBlocked': 'Sign-in blocked (locked out)',
  'auth:changePassword': 'Changed own password',
  'auth:lock': 'Screen locked',
  'auth:unlock': 'Screen unlocked',
  'auth:unlockFailed': 'Wrong password at the lock screen',
  'access:denied': 'Tried something not allowed',
  'invoices:create': 'Bill made',
  'invoices:update': 'Bill edited',
  'invoices:updateStatus': 'Bill status changed',
  'invoices:cancel': 'Bill cancelled',
  'returns:create': 'Return / credit note',
  'transactions:collectPayment': 'Payment collected on a bill',
  'transactions:clearOldHeldBills': 'Old held bills cleared',
  'customers:recordPayment': 'Customer payment',
  'customers:deletePayment': 'Customer payment deleted',
  'customers:writeOff': 'Customer due written off',
  'customers:undoWriteOff': 'Write-off undone',
  'customers:savePromise': 'Promise to pay noted',
  'customers:closePromise': 'Promise to pay closed',
  'customers:setTerms': 'Customer payment terms changed',
  'customers:saveCreditRules': 'Credit rules changed',
  'suppliers:recordPayment': 'Supplier payment',
  'suppliers:deletePayment': 'Supplier payment deleted',
  'suppliers:setOpeningBalance': 'Supplier opening balance set',
  'stock:adjust': 'Stock adjusted',
  'invoices:discountApproved': 'Discount approved by a Manager',
  'auth:approvalFailed': 'Discount approval: wrong password',
  'stock:saveEdits': 'Stock and prices edited',
  'products:setPrice': 'Selling price changed',
  'register:open': 'Register opened',
  'register:close': 'Register closed',
  'register:cashMovement': 'Cash in / out',
  'receipts:openCashDrawer': 'Cash drawer opened (test)',
  'settings:update': 'Settings saved',
  'settings:uploadLogo': 'Logo uploaded',
  'settings:removeLogo': 'Logo removed',
  'settings:testPrint': 'Test print',
  'settings:testOwnerWhatsApp': 'Test message to the owner’s WhatsApp',
  'users:create': 'User added',
  'users:deactivate': 'User deactivated',
  'users:activate': 'User activated',
  'users:makeEmployee': 'Login added to Employees',
  'users:setNotStaff': 'Login marked as the owner’s',
  'users:resetPassword': 'Password reset',
  'users:setRole': 'Role changed',
  'backup:export': 'Backup exported',
  'backup:import': 'Backup restored',
  'backup:importFileRejected': 'Backup file refused',
  'backup:undoRestore': 'Restore undone',
  'backup:delete': 'Backup deleted',
  'backup:clearTrading': 'Trial data cleared',
  'backup:factoryReset': 'Application reset started',
  'backup:settings': 'Backup settings changed',
  'backup:passwordFailed': 'Wrong password for a backup action',
  'whatsapp:shareInvoice': 'Bill sent on WhatsApp',
  'whatsapp:shareCreditNote': 'Credit note sent on WhatsApp',
  'whatsapp:shareOrder': 'Order sent on WhatsApp',
  'counters:add': 'Counter or phone added',
  'counters:newCode': 'New join code made',
  'counters:remove': 'Counter or phone removed',
  'counters:rename': 'Counter renamed',
  'counters:save': 'Other counters switched on or off',
  'counters:savePhones': 'Phone app switched on or off',
  'counters:setActive': 'Counter or phone switched on or off',
  'counters:setPerson': 'Phone given to a person',
  'phoneApp:choose': 'Phone app update file chosen',
  'phoneApp:remove': 'Phone app update file removed',
  'phoneDisplay:save': 'Customer screen settings changed',
  'phoneDelivery:load': 'Phone took deliveries out',
  'phoneDelivery:send': 'Phone sent delivery results',
  'phoneDelivery:check': 'Phone round checked',
  'phoneMe:pinSignIn': 'Signed in on own phone with PIN',
  'phoneMe:loginRefused': 'Sign-in refused on a personal phone',
  'phoneMe:punch': 'Clocked in or out from phone (PIN)',
  'phoneMe:fingerPunch': 'Clocked in or out from phone (fingerprint)',
  'phoneMe:fingerOn': 'Fingerprint set up on phone',
  'phoneMe:fingerOff': 'Fingerprint removed from phone',
  'phoneMe:askLeave': 'Leave asked from phone',
  'phoneMe:askCorrection': 'Attendance correction asked from phone',
  'phoneMe:cancelRequest': 'Request taken back on phone',
  'phoneStock:receive': 'Goods received on phone (held)',
  'phoneStock:purchase': 'Purchase saved from phone',
  'phoneStock:addProduct': 'Product added from phone',
  'phoneStock:addSupplier': 'Supplier added from phone',
  'phoneStock:noteShelfExpiry': 'Expiry noted from phone',
  'attendance:punch': 'Clocked in or out at the computer',
  'attendance:save': 'Attendance entered or corrected',
  'attendance:delete': 'Attendance entry deleted',
  'attendance:wrongPin': 'Wrong PIN at clock in',
  'attendance:wrongFinger': 'Fingerprint not accepted at clock in',
  'attendance:printRegister': 'Attendance register printed',
  'employees:save': 'Employee added or edited',
  'employees:setPin': 'Employee PIN set',
  'employees:setPermissions': 'Employee permissions changed',
  'employees:openAccount': 'Employee credit account opened',
  'employees:saveExtras': 'Employee details changed',
  'employees:addDocument': 'Employee document added',
  'employees:removeDocument': 'Employee document removed',
  'employees:openDocument': 'Employee document opened',
  'employees:leave': 'Employee left the shop',
  'staffRequests:answer': 'Staff request answered',
  'staffAlerts:review': 'Staff alert reviewed',
  'leave:save': 'Leave recorded',
  'leave:delete': 'Leave deleted',
  'holidays:save': 'Holiday saved',
  'holidays:delete': 'Holiday deleted',
  'shifts:save': 'Shift times saved',
  'roster:copyWeek': 'Roster copied from another week',
  'salary:pay': 'Salary paid',
  'salary:saveRules': 'Salary rules changed',
  'salary:bonusRun': 'Bonus given',
  'salary:removeBonus': 'Bonus removed',
  'salary:printSlip': 'Salary slip printed',
  'salary:shareSlip': 'Salary slip sent on WhatsApp',
  'advances:record': 'Salary advance recorded',
  'advances:run': 'Salary advances taken back',
  'auth:switchUser': 'Switched to another user',
  'auth:switchFailed': 'Switch user: wrong password',
  'sales:void': 'Item or bill removed at the till',
  'invoices:creditApproved': 'Credit over the limit approved',
  'upi:received': 'UPI payment received',
  'orders:create': 'Delivery order taken',
  'orders:update': 'Delivery order edited',
  'orders:cancel': 'Delivery order cancelled',
  'orders:reschedule': 'Delivery order moved to another day',
  'orders:makeBill': 'Delivery order packed and billed',
  'orders:sendOut': 'Delivery orders sent out',
  'orders:markDelivered': 'Delivery order delivered',
  'orders:markNotDelivered': 'Delivery order not delivered',
  'orders:markPaidInAdvance': 'Delivery order paid by UPI in advance',
  'orders:undoDelivered': 'Delivered undone',
  'orders:undoSendOut': 'Send out undone',
  'orders:recordHandover': 'Delivery cash handed over',
  'orders:addComplaint': 'Delivery complaint noted',
  'orders:updateSettings': 'Delivery rules changed',
  'orders:setDay': 'Delivery day opened or closed',
  'orders:saveStaff': 'Delivery staff changed',
  'orders:saveSlots': 'Delivery times changed',
  'orders:saveAreaCharges': 'Delivery charge by area changed',
  'orders:setStopOrder': 'Delivery stops put in order',
  'orders:printSlips': 'Delivery slips printed',
  'orders:createStanding': 'Regular order added',
  'orders:makeStanding': 'Order made a regular order',
  'orders:updateStanding': 'Regular order edited',
  'orders:deleteStanding': 'Regular order deleted',
  'orders:runStanding': 'Regular orders made for the day',
}

const VERBS: Record<string, string> = { create: 'added', update: 'edited', delete: 'deleted' }

/** "products:update" -> "Products edited"; known actions have their own words. */
export function activityLabel(action: string): string {
  if (LABELS[action]) return LABELS[action]
  const [area = '', verb = ''] = action.split(':')
  const thing = area.replace(/([a-z])([A-Z])/g, '$1 $2')
  const words = `${thing.charAt(0).toUpperCase()}${thing.slice(1)} ${VERBS[verb] ?? verb.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()}`
  return words.trim() || action
}

const MAX_SUMMARY = 160
/** Keys that only repeat the user or are too long to be useful in one line. */
const SKIP_KEYS = new Set(['actor', 'updated', 'passwordHash', 'password', 'temporaryPassword'])

/** One line from the stored details (usually JSON): "invoiceNumber: INV-2627-00001 · total: 120". */
export function activitySummary(details: string | null | undefined): string {
  const text = String(details ?? '').trim()
  if (!text) return ''
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return text.length > MAX_SUMMARY ? `${text.slice(0, MAX_SUMMARY - 1)}…` : text
  }
  if (!parsed || typeof parsed !== 'object') return String(parsed)
  if (Array.isArray((parsed as { changes?: unknown }).changes)) {
    const changes = (parsed as { changes: Array<{ label?: string; from?: string; to?: string }> }).changes
    const line = changes.map((c) => `${c.label}: ${c.from} → ${c.to}`).join(' · ') || 'No changes'
    return line.length > MAX_SUMMARY ? `${line.slice(0, MAX_SUMMARY - 1)}…` : line
  }
  const parts: string[] = []
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (SKIP_KEYS.has(key) || value === null || value === undefined || value === '') continue
    if (typeof value === 'object') continue
    parts.push(`${key}: ${String(value)}`)
  }
  const line = parts.join(' · ')
  return line.length > MAX_SUMMARY ? `${line.slice(0, MAX_SUMMARY - 1)}…` : line
}

/** The group an action belongs to, for its colour on screen; null when it is in none. */
export function activityGroupOf(action: string): ActivityGroup | null {
  for (const group of ACTIVITY_GROUPS) {
    if (group.match.some((match) => (match.endsWith(':') ? action.startsWith(match) : action === match))) return group.id
  }
  return null
}

/** "employeeId" -> "Employee id", "invoice_number" -> "Invoice number". */
export function activityKeyLabel(key: string): string {
  const words = key.replace(/_/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2').trim().toLowerCase()
  return words ? `${words.charAt(0).toUpperCase()}${words.slice(1)}` : key
}

const MAX_PAIR_VALUE = 200

/**
 * The stored details as label and value pairs, for chips and the opened row.
 * A settings save gives one pair for each changed setting ("10 → 12"); text that is not JSON gives one pair with no label.
 */
export function activityPairs(details: string | null | undefined): Array<{ label: string; value: string }> {
  const text = String(details ?? '').trim()
  if (!text) return []
  const clip = (value: string) => (value.length > MAX_PAIR_VALUE ? `${value.slice(0, MAX_PAIR_VALUE - 1)}…` : value)
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return [{ label: '', value: clip(text) }]
  }
  if (!parsed || typeof parsed !== 'object') return [{ label: '', value: clip(String(parsed)) }]
  if (Array.isArray((parsed as { changes?: unknown }).changes)) {
    const changes = (parsed as { changes: Array<{ label?: string; from?: string; to?: string }> }).changes
    return changes.map((change) => ({ label: String(change.label ?? ''), value: clip(`${change.from ?? ''} → ${change.to ?? ''}`) }))
  }
  const pairs: Array<{ label: string; value: string }> = []
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (SKIP_KEYS.has(key) || value === null || value === undefined || value === '') continue
    if (typeof value === 'object') {
      if (Array.isArray(value) && value.length && value.every((item) => typeof item !== 'object')) pairs.push({ label: activityKeyLabel(key), value: clip(value.join(', ')) })
      continue
    }
    pairs.push({ label: activityKeyLabel(key), value: typeof value === 'boolean' ? (value ? 'Yes' : 'No') : clip(String(value)) })
  }
  return pairs
}

/** Local calendar day of an instant as YYYY-MM-DD, for grouping a list by day. */
export function activityDayKey(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}
