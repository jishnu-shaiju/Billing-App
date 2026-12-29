import { STAMPS, type SchemaPart } from './part'

/*
 * Offers, gift vouchers and loyalty points.
 *
 * A customer's points and a voucher's balance are not stored anywhere: they
 * are the sum of the rows of loyalty_ledger and voucher_ledger. (No running
 * total table is kept for them: the queries add the rows up.) A ledger row's
 * owner and amount are never changed and a row is never removed, only marked
 * deleted, as with customer_ledger.
 */

/** Refuses changing a ledger row's owner or amount, and removing a row. */
function ledgerRules(ledger: string, owner: string, amount: string): string {
  return `
CREATE TRIGGER ${ledger}_fixed BEFORE UPDATE OF ${owner}, ${amount} ON ${ledger}
WHEN NEW.${owner} IS NOT OLD.${owner} OR NEW.${amount} IS NOT OLD.${amount}
BEGIN
  SELECT RAISE(ABORT, 'A ${ledger} row is never changed; add a correcting row.');
END;

CREATE TRIGGER ${ledger}_kept BEFORE DELETE ON ${ledger}
BEGIN
  SELECT RAISE(ABORT, 'A ${ledger} row is never deleted; mark it deleted.');
END;
`
}

export const OFFERS_PART: SchemaPart = {
  tables: ['offers', 'offer_items', 'vouchers', 'voucher_ledger', 'loyalty_ledger'],
  sql: `
-- Offers, gift vouchers and loyalty points --------------------------------------

CREATE TABLE offers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  -- percent, flat, buy_get, qty_price, bill, combo, buy_other, near_expiry
  kind TEXT NOT NULL,
  -- On one product, or every product of one category. Both empty: a bill offer, a combo, or near-expiry stock of everything.
  product_id TEXT REFERENCES products (id),
  category_id TEXT REFERENCES categories (id),
  -- The offer's figure is a percentage (percent, buy_other, near_expiry) or rupees (flat, qty_price, bill, combo).
  percent REAL NOT NULL DEFAULT 0,
  value_paise INTEGER NOT NULL DEFAULT 0,
  buy_qty_m INTEGER NOT NULL DEFAULT 0,
  get_qty_m INTEGER NOT NULL DEFAULT 0,
  -- buy_other: the product given free or cheaper.
  get_product_id TEXT REFERENCES products (id),
  -- bill: the least the bill must come to.
  min_spend_paise INTEGER,
  -- near_expiry: stock expiring within this many days (0 = today).
  expiry_days INTEGER,
  -- First and last local day, YYYY-MM-DD. Empty: no limit.
  start_date TEXT,
  end_date TEXT,
  -- Days of the week it runs, as "1,2,5" (0 = Sunday). Empty: every day.
  days TEXT,
  -- Hours it runs each day, HH:MM. Both empty: all day.
  start_time TEXT,
  end_time TEXT,
  members_only INTEGER NOT NULL DEFAULT 0,
  -- Limits. Empty: none.
  max_per_bill_m INTEGER,
  max_total_m INTEGER,
  budget_paise INTEGER,
  -- 0: not together with a typed-in discount or loyalty points.
  combinable INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 1,
  ${STAMPS}
);
CREATE INDEX offers_active ON offers (active) WHERE deleted_at IS NULL;

-- The products of a combo, and how many of each make one set.
CREATE TABLE offer_items (
  id TEXT PRIMARY KEY,
  offer_id TEXT NOT NULL REFERENCES offers (id),
  product_id TEXT NOT NULL REFERENCES products (id),
  qty_m INTEGER NOT NULL,
  line_no INTEGER NOT NULL DEFAULT 0,
  ${STAMPS}
);
CREATE INDEX offer_items_offer ON offer_items (offer_id);
CREATE INDEX invoice_items_offer ON invoice_items (offer_id) WHERE offer_id IS NOT NULL;
CREATE INDEX invoices_bill_offer ON invoices (bill_offer_id) WHERE bill_offer_id IS NOT NULL;

CREATE TABLE vouchers (
  id TEXT PRIMARY KEY,
  -- GV-7KQ2-M9XA
  code TEXT NOT NULL,
  -- What it was issued for. What is left is the sum of voucher_ledger.
  face_paise INTEGER NOT NULL,
  -- cash, upi, card, free
  paid_method TEXT NOT NULL,
  customer_id TEXT REFERENCES customers (id),
  -- Last local day it can be spent, YYYY-MM-DD. Empty: no end.
  expires_on TEXT,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'void')),
  void_reason TEXT,
  voided_at TEXT,
  voided_by TEXT,
  -- The register day the money for it was taken in.
  cash_session_id TEXT,
  user_id TEXT,
  user_name TEXT,
  at TEXT NOT NULL,
  ${STAMPS}
);
CREATE UNIQUE INDEX vouchers_code ON vouchers (code);
CREATE INDEX vouchers_session ON vouchers (cash_session_id, paid_method);

CREATE TABLE voucher_ledger (
  id TEXT PRIMARY KEY,
  voucher_id TEXT NOT NULL REFERENCES vouchers (id),
  -- Plus: value put on the voucher (issued, or put back when a bill is cancelled). Minus: spent on a bill.
  value_paise INTEGER NOT NULL,
  -- issue, use, put_back
  kind TEXT NOT NULL,
  invoice_id TEXT,
  user_id TEXT,
  at TEXT NOT NULL,
  ${STAMPS}
);
CREATE INDEX voucher_ledger_voucher ON voucher_ledger (voucher_id);
CREATE INDEX voucher_ledger_invoice ON voucher_ledger (invoice_id) WHERE invoice_id IS NOT NULL;
${ledgerRules('voucher_ledger', 'voucher_id', 'value_paise')}

CREATE TABLE loyalty_ledger (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers (id),
  -- Plus: points earned or given back. Minus: points used or taken back.
  points INTEGER NOT NULL,
  -- earn, redeem, reverse (the bill was cancelled), return (items came back)
  kind TEXT NOT NULL,
  invoice_id TEXT,
  return_id TEXT,
  note TEXT,
  user_id TEXT,
  at TEXT NOT NULL,
  ${STAMPS}
);
CREATE INDEX loyalty_ledger_customer ON loyalty_ledger (customer_id, at);
CREATE INDEX loyalty_ledger_invoice ON loyalty_ledger (invoice_id) WHERE invoice_id IS NOT NULL;
${ledgerRules('loyalty_ledger', 'customer_id', 'points')}
`,
}
