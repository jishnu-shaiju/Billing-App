import { STAMPS, type SchemaPart } from './part'

/*
 * Purchases from suppliers, supplier returns and payments.
 *
 * What the shop owes a supplier is still only the sum of supplier_ledger
 * (v1.ts). The tables here hold the papers behind those rows: the supplier's
 * bill with its lines, the debit note of goods sent back, and the money that
 * changed hands (so the cash register can count cash paid to suppliers).
 */
export const PURCHASES_PART: SchemaPart = {
  tables: ['purchases', 'purchase_items', 'supplier_payments', 'supplier_returns', 'supplier_return_items'],
  sql: `
CREATE TABLE purchases (
  id TEXT PRIMARY KEY,
  supplier_id TEXT NOT NULL REFERENCES suppliers (id),
  -- The number and date printed on the supplier's own bill.
  supplier_bill_no TEXT COLLATE NOCASE,
  supplier_bill_date TEXT,
  -- The day the goods came in, as the shop's clock showed it (YYYY-MM-DD).
  received_date TEXT NOT NULL,
  -- Before GST, the GST, taken off by the supplier, and what the bill comes to.
  taxable_paise INTEGER NOT NULL DEFAULT 0,
  tax_paise INTEGER NOT NULL DEFAULT 0,
  discount_paise INTEGER NOT NULL DEFAULT 0,
  total_paise INTEGER NOT NULL DEFAULT 0,
  -- Paid to the supplier when the goods came. The rest went on the supplier's account.
  paid_now_paise INTEGER NOT NULL DEFAULT 0,
  payment_method TEXT,
  notes TEXT,
  user_id TEXT,
  user_name TEXT,
  status TEXT NOT NULL DEFAULT 'saved' CHECK (status IN ('saved', 'cancelled')),
  cancelled_at TEXT,
  cancel_reason TEXT,
  at TEXT NOT NULL,
  ${STAMPS}
);
CREATE INDEX purchases_supplier ON purchases (supplier_id, received_date);
CREATE INDEX purchases_date ON purchases (received_date);
CREATE INDEX purchases_bill_no ON purchases (supplier_id, supplier_bill_no);

CREATE TABLE purchase_items (
  id TEXT PRIMARY KEY,
  purchase_id TEXT NOT NULL REFERENCES purchases (id),
  line_no INTEGER NOT NULL,
  product_id TEXT NOT NULL REFERENCES products (id),
  -- The product's name, unit and HSN on the day.
  name TEXT NOT NULL,
  unit TEXT,
  hsn TEXT,
  qty_m INTEGER NOT NULL,
  -- Cost of one unit before GST.
  cost_paise INTEGER NOT NULL DEFAULT 0,
  gst_rate REAL NOT NULL DEFAULT 0,
  taxable_paise INTEGER NOT NULL DEFAULT 0,
  tax_paise INTEGER NOT NULL DEFAULT 0,
  total_paise INTEGER NOT NULL DEFAULT 0,
  -- Filled only when the purchase set a new MRP or selling price on the product.
  mrp_paise INTEGER,
  selling_price_paise INTEGER,
  batch_no TEXT,
  expiry_date TEXT,
  ${STAMPS}
);
CREATE INDEX purchase_items_purchase ON purchase_items (purchase_id, line_no);
CREATE INDEX purchase_items_product ON purchase_items (product_id);

CREATE TABLE supplier_payments (
  id TEXT PRIMARY KEY,
  supplier_id TEXT NOT NULL REFERENCES suppliers (id),
  -- The row of supplier_ledger this money is.
  ledger_id TEXT REFERENCES supplier_ledger (id),
  -- Set when the money was paid with a purchase.
  purchase_id TEXT REFERENCES purchases (id),
  -- Plus: money that left the shop. Minus: money that came back (a payment or purchase cancelled, a refund for returned goods).
  amount_paise INTEGER NOT NULL,
  -- cash, upi, bank, cheque, card
  method TEXT NOT NULL,
  reference TEXT,
  note TEXT,
  -- The cash register session open on this phone at the time, so cash paid out is counted when it is closed.
  cash_session_id TEXT REFERENCES cash_sessions (id),
  -- On a row that takes back an earlier payment: that payment.
  reverses_id TEXT,
  user_id TEXT,
  at TEXT NOT NULL,
  ${STAMPS}
);
CREATE INDEX supplier_payments_supplier ON supplier_payments (supplier_id, at);
CREATE INDEX supplier_payments_session ON supplier_payments (cash_session_id) WHERE cash_session_id IS NOT NULL;
CREATE INDEX supplier_payments_at ON supplier_payments (at);

CREATE TABLE supplier_returns (
  id TEXT PRIMARY KEY,
  -- The debit note number, e.g. DN-A-2627-00001.
  number TEXT NOT NULL,
  supplier_id TEXT NOT NULL REFERENCES suppliers (id),
  -- The purchase the goods came with, when known.
  purchase_id TEXT REFERENCES purchases (id),
  return_date TEXT NOT NULL,
  reason TEXT NOT NULL,
  notes TEXT,
  -- credit: taken off what the shop owes. refund: the supplier paid the money back.
  settlement TEXT NOT NULL DEFAULT 'credit' CHECK (settlement IN ('credit', 'refund')),
  refund_method TEXT,
  taxable_paise INTEGER NOT NULL DEFAULT 0,
  tax_paise INTEGER NOT NULL DEFAULT 0,
  total_paise INTEGER NOT NULL DEFAULT 0,
  user_id TEXT,
  user_name TEXT,
  status TEXT NOT NULL DEFAULT 'saved' CHECK (status IN ('saved', 'cancelled')),
  cancelled_at TEXT,
  cancel_reason TEXT,
  at TEXT NOT NULL,
  ${STAMPS}
);
CREATE UNIQUE INDEX supplier_returns_number ON supplier_returns (number);
CREATE INDEX supplier_returns_supplier ON supplier_returns (supplier_id, at);
CREATE INDEX supplier_returns_purchase ON supplier_returns (purchase_id);

CREATE TABLE supplier_return_items (
  id TEXT PRIMARY KEY,
  return_id TEXT NOT NULL REFERENCES supplier_returns (id),
  line_no INTEGER NOT NULL,
  product_id TEXT NOT NULL REFERENCES products (id),
  name TEXT NOT NULL,
  unit TEXT,
  qty_m INTEGER NOT NULL,
  -- Cost of one unit before GST, as it was bought.
  cost_paise INTEGER NOT NULL DEFAULT 0,
  gst_rate REAL NOT NULL DEFAULT 0,
  taxable_paise INTEGER NOT NULL DEFAULT 0,
  tax_paise INTEGER NOT NULL DEFAULT 0,
  total_paise INTEGER NOT NULL DEFAULT 0,
  ${STAMPS}
);
CREATE INDEX supplier_return_items_return ON supplier_return_items (return_id, line_no);
`,
}
