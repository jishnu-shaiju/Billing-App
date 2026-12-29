import { STAMPS, type SchemaPart } from './part'

/* Returns and exchanges, offers, gift vouchers, loyalty points. */
export const SALES_PART: SchemaPart = {
  tables: ['sales_returns', 'sales_return_items'],
  sql: `
-- Returns and exchanges -----------------------------------------------------

-- One credit note: items a customer brought back.
CREATE TABLE sales_returns (
  id TEXT PRIMARY KEY,
  -- Credit note number, its own series: CN-A-2627-00001.
  number TEXT NOT NULL,
  -- Local date and time the return was made.
  return_date TEXT NOT NULL,
  -- NULL for a return without a bill.
  invoice_id TEXT REFERENCES invoices (id),
  customer_id TEXT REFERENCES customers (id),
  reason TEXT,
  -- How the refund went back: cash, upi, card, account (the customer's account) or exchange (spent on a new bill).
  refund_method TEXT NOT NULL,
  -- What the returned items were worth, GST inside. Always due_adjusted + refund + exchange.
  total_paise INTEGER NOT NULL DEFAULT 0,
  tax_paise INTEGER NOT NULL DEFAULT 0,
  round_off_paise INTEGER NOT NULL DEFAULT 0,
  -- Part that only lowered what was still unpaid on the bill (no money handed back).
  due_adjusted_paise INTEGER NOT NULL DEFAULT 0,
  -- Part handed back by refund_method.
  refund_paise INTEGER NOT NULL DEFAULT 0,
  -- Part spent on a new bill in an exchange, and that bill once it is saved.
  exchange_paise INTEGER NOT NULL DEFAULT 0,
  exchange_invoice_id TEXT REFERENCES invoices (id),
  -- UPI or card reference of the refund.
  reference TEXT,
  approved_by TEXT,
  user_id TEXT,
  user_name TEXT,
  cash_session_id TEXT,
  at TEXT NOT NULL,
  ${STAMPS}
);
CREATE UNIQUE INDEX sales_returns_number ON sales_returns (number) WHERE deleted_at IS NULL;
CREATE INDEX sales_returns_date ON sales_returns (return_date);
CREATE INDEX sales_returns_invoice ON sales_returns (invoice_id) WHERE invoice_id IS NOT NULL;
CREATE INDEX sales_returns_exchange ON sales_returns (exchange_invoice_id) WHERE exchange_invoice_id IS NOT NULL;
CREATE INDEX sales_returns_session ON sales_returns (cash_session_id, refund_method);

CREATE TABLE sales_return_items (
  id TEXT PRIMARY KEY,
  return_id TEXT NOT NULL REFERENCES sales_returns (id),
  line_no INTEGER NOT NULL,
  -- The line of the bill it was sold on. NULL for a return without a bill.
  invoice_item_id TEXT REFERENCES invoice_items (id),
  product_id TEXT REFERENCES products (id),
  -- As printed on the bill.
  name TEXT NOT NULL,
  unit TEXT,
  hsn TEXT,
  qty_m INTEGER NOT NULL,
  unit_price_paise INTEGER NOT NULL DEFAULT 0,
  gst_rate REAL NOT NULL DEFAULT 0,
  -- What was really paid for the returned quantity: after the bill discount, split into value and GST.
  taxable_paise INTEGER NOT NULL DEFAULT 0,
  tax_paise INTEGER NOT NULL DEFAULT 0,
  total_paise INTEGER NOT NULL DEFAULT 0,
  -- Purchase price at the time of sale, for profit reports.
  cost_paise INTEGER,
  -- 1: cannot be sold again. It was written off instead of going back on the shelf.
  damaged INTEGER NOT NULL DEFAULT 0,
  ${STAMPS}
);
CREATE INDEX sales_return_items_return ON sales_return_items (return_id);
CREATE INDEX sales_return_items_line ON sales_return_items (invoice_item_id) WHERE invoice_item_id IS NOT NULL;
`,
}
