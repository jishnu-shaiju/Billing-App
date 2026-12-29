/*
 * Items handed to the Bill screen from another page: an estimate being turned
 * into a bill, or the charge of an alteration order. Nothing is written to the
 * shop's data here; the Bill screen picks this up when it is shown next and
 * the bill is then made and paid in the normal way.
 */
export interface IncomingLine {
  productId: string | null
  name: string
  categoryId?: string | null
  unit: string | null
  listPrice: number
  unitPrice: number
  quantity: number
  discount: number
  gstRate: number
  stock: number | null
}

export interface IncomingBill {
  lines: IncomingLine[]
  customerId: string | null
  customerName: string | null
  discount: number
  /** Marked as billed once the bill is saved. */
  estimateId?: string
  alterationId?: string
  /** Shown on the Bill screen so the shopkeeper knows where the items came from. */
  from: string
}

const KEY = 'sale.incoming'

export function setIncomingBill(bill: IncomingBill | null): void {
  try {
    if (bill) localStorage.setItem(KEY, JSON.stringify(bill))
    else localStorage.removeItem(KEY)
  } catch { /* the hand-over then does not happen; nothing is lost */ }
}

/** Reads it once: the Bill screen takes it over. */
export function takeIncomingBill(): IncomingBill | null {
  try {
    const found = JSON.parse(localStorage.getItem(KEY) ?? 'null') as IncomingBill | null
    localStorage.removeItem(KEY)
    return found && Array.isArray(found.lines) ? found : null
  } catch {
    return null
  }
}
