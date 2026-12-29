/*
 * An exchange waiting for its new bill: the items of an old bill the
 * customer is handing back. It is only a note on this phone until the new
 * bill is saved; saving writes the return and the bill together.
 */
export interface PendingExchange {
  invoiceId: string
  /** The old bill's number, to show. */
  number: string
  lines: Array<{ invoiceItemId: string; quantity: number; name: string }>
  /** What the returned items are worth towards the new bill. */
  credit: number
}

const KEY = 'sale.exchange'

export function pendingExchange(): PendingExchange | null {
  try {
    const found = JSON.parse(localStorage.getItem(KEY) ?? 'null') as PendingExchange | null
    return found && typeof found.invoiceId === 'string' && Array.isArray(found.lines) && Number.isFinite(found.credit) ? found : null
  } catch {
    return null
  }
}

export function setPendingExchange(exchange: PendingExchange | null): void {
  if (exchange) localStorage.setItem(KEY, JSON.stringify(exchange))
  else localStorage.removeItem(KEY)
}
