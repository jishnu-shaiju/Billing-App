import { calculateBill } from './billing'

/** The parts of a terminal cart line needed to build an invoice. */
export interface CartLineInput {
  product: { id: number; name: string; price: number; gstSlab?: number | string | null }
  quantity: number
  priceOverride?: number
  itemDiscount?: number
}

export interface InvoiceLineOutput {
  /** 0 for a custom one-off item; the main process creates its hidden product. */
  productId: number
  customName?: string
  gstSlab?: number
  quantity: number
  unitPrice: number
  discount: number
  /** Line total after the item discount, before any bill discount (as the main process stores it). */
  total: number
}

/** Custom items typed in at the till have no catalogue product yet (negative temporary ID). */
export function isCustomCartLine(line: CartLineInput): boolean {
  return !(line.product.id > 0)
}

/**
 * Converts cart lines into invoice lines without changing the cart (no
 * mutation). Totals use the shared paise-based bill maths, so they match what
 * the main process recalculates.
 */
export function cartToInvoiceLines(cart: CartLineInput[]): InvoiceLineOutput[] {
  const bill = calculateBill(
    cart.map((line) => ({
      quantity: line.quantity,
      unitPrice: line.priceOverride ?? line.product.price,
      discount: line.itemDiscount ?? 0,
      gstSlab: Number(line.product.gstSlab) || 0,
    })),
  )

  return cart.map((line, index) => {
    const computed = bill.lines[index]
    const base = {
      quantity: computed.quantity,
      unitPrice: computed.unitPrice,
      discount: computed.discount,
      total: computed.total,
    }
    return isCustomCartLine(line)
      ? { productId: 0, customName: line.product.name, gstSlab: Number(line.product.gstSlab) || 0, ...base }
      : { productId: line.product.id, ...base }
  })
}
