import type { Migration } from '../migrate'
import { CASH_PART } from './cash'
import { STAMPS } from './part'
import { PURCHASES_PART } from './purchases'
import { SALES_PART } from './sales'
import { STAFF_PART } from './staff'
import { STOCK_PART } from './stock'
import { CREDIT_PART } from './credit'
import { OFFERS_PART } from './offers'
import { REPORTS_PART } from './reports'

/*
 * Schema version 1.
 *
 * Not frozen yet: tables for later stages (purchases, offers, vouchers,
 * returns, staff…) are added to this version until the app is first
 * installed in the shop. From that day every change is a new migration.
 *
 * Rules every shop table follows, so that a sync server can be added later
 * without changing the tables (docs/PHASE2.md):
 * - `id` is a UUID made on the phone, never a counter.
 * - `created_at`, `updated_at` (UTC, ISO 8601), `deleted_at` (soft delete)
 *   and `device_id` (the phone that last wrote the row).
 * - Money is whole paise (`*_paise`), quantities whole thousandths (`*_m`).
 * - Stock, and what customers and suppliers owe, are never stored as a number
 *   that is overwritten. They are the sum of the rows of `stock_movements`,
 *   `customer_ledger` and `supplier_ledger`. The `*_levels` / `*_balances`
 *   tables are only a running total kept by triggers so lists stay fast; they
 *   can be thrown away and rebuilt from the rows at any time.
 */

const PARTS = [PURCHASES_PART, CASH_PART, SALES_PART, STAFF_PART, STOCK_PART, CREDIT_PART, OFFERS_PART, REPORTS_PART]

/** Tables that hold shop records and will be synced in phase two. */
/** The tables of the first stages, written out below. */
export const BASE_TABLES = [
  'devices',
  'users',
  'user_permissions',
  'settings',
  'activity_logs',
  'categories',
  'products',
  'stock_movements',
  'customers',
  'customer_ledger',
  'suppliers',
  'supplier_ledger',
  'bill_sequences',
  'invoices',
  'invoice_items',
  'invoice_payments',
  'held_bills',
  'cash_sessions',
  'cash_movements',
] as const

export const SHOP_TABLES: readonly string[] = [...BASE_TABLES, ...PARTS.flatMap((part) => part.tables)]

/** Tables that belong to this phone only and never leave it. */
export const LOCAL_TABLES = ['schema_migrations', 'local_meta', 'stock_levels', 'customer_balances', 'supplier_balances', 'print_jobs', 'backup_log'] as const

/**
 * A ledger whose rows are added up: the amount of a row is never changed and
 * a row is never removed, only marked deleted (which takes it out of the sum).
 */
function sumTriggers(ledger: string, owner: string, amount: string, totals: string): string {
  return `
CREATE TABLE ${totals} (
  ${owner} TEXT PRIMARY KEY,
  total INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;

CREATE TRIGGER ${ledger}_added AFTER INSERT ON ${ledger} WHEN NEW.deleted_at IS NULL
BEGIN
  INSERT OR IGNORE INTO ${totals} (${owner}, total) VALUES (NEW.${owner}, 0);
  UPDATE ${totals} SET total = total + NEW.${amount} WHERE ${owner} = NEW.${owner};
END;

CREATE TRIGGER ${ledger}_fixed BEFORE UPDATE OF ${owner}, ${amount} ON ${ledger}
WHEN NEW.${owner} IS NOT OLD.${owner} OR NEW.${amount} IS NOT OLD.${amount}
BEGIN
  SELECT RAISE(ABORT, 'A ${ledger} row is never changed; add a correcting row.');
END;

CREATE TRIGGER ${ledger}_removed AFTER UPDATE OF deleted_at ON ${ledger} WHEN OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL
BEGIN
  UPDATE ${totals} SET total = total - OLD.${amount} WHERE ${owner} = OLD.${owner};
END;

CREATE TRIGGER ${ledger}_restored AFTER UPDATE OF deleted_at ON ${ledger} WHEN OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NULL
BEGIN
  INSERT OR IGNORE INTO ${totals} (${owner}, total) VALUES (NEW.${owner}, 0);
  UPDATE ${totals} SET total = total + NEW.${amount} WHERE ${owner} = NEW.${owner};
END;

CREATE TRIGGER ${ledger}_kept BEFORE DELETE ON ${ledger}
BEGIN
  SELECT RAISE(ABORT, 'A ${ledger} row is never deleted; mark it deleted.');
END;
`
}

/** The statement that rebuilds a running total from its rows (used by the self-check and after a restore). */
export const REBUILD_TOTALS: ReadonlyArray<{ totals: string; sql: string }> = [
  ['stock_movements', 'product_id', 'qty_m', 'stock_levels'],
  ['customer_ledger', 'customer_id', 'amount_paise', 'customer_balances'],
  ['supplier_ledger', 'supplier_id', 'amount_paise', 'supplier_balances'],
].map(([ledger, owner, amount, totals]) => ({
  totals,
  sql: `DELETE FROM ${totals};
INSERT INTO ${totals} (${owner}, total) SELECT ${owner}, SUM(${amount}) FROM ${ledger} WHERE deleted_at IS NULL GROUP BY ${owner};`,
}))

const sql = `
-- This phone -----------------------------------------------------------------

CREATE TABLE local_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
) WITHOUT ROWID;

CREATE TABLE devices (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  -- One letter or digit in this phone's bill numbers: INV-A-2627-00001.
  bill_letter TEXT NOT NULL,
  ${STAMPS}
);
CREATE UNIQUE INDEX devices_letter ON devices (bill_letter) WHERE deleted_at IS NULL;

-- People ---------------------------------------------------------------------

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  pin_hash TEXT,
  role TEXT NOT NULL CHECK (role IN ('Cashier', 'Manager', 'Admin')),
  full_name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  not_staff INTEGER NOT NULL DEFAULT 0,
  last_login_at TEXT,
  ${STAMPS}
);
CREATE UNIQUE INDEX users_username ON users (username) WHERE deleted_at IS NULL;

CREATE TABLE user_permissions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id),
  permission TEXT NOT NULL,
  ${STAMPS}
);
CREATE UNIQUE INDEX user_permissions_one ON user_permissions (user_id, permission) WHERE deleted_at IS NULL;

CREATE TABLE settings (
  id TEXT PRIMARY KEY,
  key TEXT NOT NULL,
  -- JSON
  value TEXT NOT NULL,
  ${STAMPS}
);
CREATE UNIQUE INDEX settings_key ON settings (key) WHERE deleted_at IS NULL;

CREATE TABLE activity_logs (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL,
  user_id TEXT,
  user_name TEXT,
  action TEXT NOT NULL,
  -- JSON
  details TEXT,
  important INTEGER NOT NULL DEFAULT 0,
  ${STAMPS}
);
CREATE INDEX activity_logs_at ON activity_logs (at);
CREATE INDEX activity_logs_action ON activity_logs (action, at);

-- Catalogue ------------------------------------------------------------------

CREATE TABLE suppliers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL COLLATE NOCASE,
  contact_person TEXT,
  phone TEXT,
  email TEXT,
  address TEXT,
  gstin TEXT,
  payment_days INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  ${STAMPS}
);
CREATE INDEX suppliers_name ON suppliers (name);

CREATE TABLE categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL COLLATE NOCASE,
  description TEXT,
  parent_id TEXT REFERENCES categories (id),
  default_gst_rate REAL,
  default_hsn TEXT,
  default_unit TEXT,
  default_low_stock_m INTEGER,
  default_supplier_id TEXT REFERENCES suppliers (id),
  color TEXT,
  till_order INTEGER,
  ${STAMPS}
);
CREATE UNIQUE INDEX categories_name ON categories (name) WHERE deleted_at IS NULL;

CREATE TABLE products (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL COLLATE NOCASE,
  name_ml TEXT,
  short_name TEXT COLLATE NOCASE,
  item_code TEXT COLLATE NOCASE,
  barcode TEXT NOT NULL,
  category_id TEXT NOT NULL REFERENCES categories (id),
  supplier_id TEXT REFERENCES suppliers (id),
  purchase_price_paise INTEGER NOT NULL DEFAULT 0,
  selling_price_paise INTEGER NOT NULL DEFAULT 0,
  mrp_paise INTEGER,
  gst_rate REAL NOT NULL DEFAULT 0,
  hsn TEXT,
  unit TEXT NOT NULL DEFAULT 'Nos',
  track_stock INTEGER NOT NULL DEFAULT 1,
  low_stock_m INTEGER NOT NULL DEFAULT 0,
  shelf_location TEXT,
  description TEXT,
  -- Dress lines of one design share a style code; size and colour tell them apart (PARITY Q18).
  style_code TEXT COLLATE NOCASE,
  size TEXT,
  colour TEXT,
  -- Names and codes in a loose spelling, written by the data layer, so search is one indexed-free scan of a short column.
  search_key TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  ${STAMPS}
);
CREATE UNIQUE INDEX products_barcode ON products (barcode) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX products_item_code ON products (item_code) WHERE deleted_at IS NULL AND item_code IS NOT NULL;
CREATE INDEX products_name ON products (name);
CREATE INDEX products_short_name ON products (short_name);
CREATE INDEX products_category ON products (category_id);
CREATE INDEX products_style ON products (style_code) WHERE style_code IS NOT NULL;

CREATE TABLE stock_movements (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products (id),
  -- Plus is stock coming in, minus is stock going out.
  qty_m INTEGER NOT NULL,
  -- opening, sale, sale_return, purchase, purchase_return, adjust, count, wastage, repack_out, repack_in, cancel
  kind TEXT NOT NULL,
  reason TEXT,
  note TEXT,
  -- The record that caused it, e.g. invoices + the bill's id.
  ref_table TEXT,
  ref_id TEXT,
  unit_cost_paise INTEGER,
  user_id TEXT,
  at TEXT NOT NULL,
  ${STAMPS}
);
CREATE INDEX stock_movements_product ON stock_movements (product_id, at);
CREATE INDEX stock_movements_ref ON stock_movements (ref_table, ref_id);
${sumTriggers('stock_movements', 'product_id', 'qty_m', 'stock_levels')}

-- Customers and suppliers ----------------------------------------------------

CREATE TABLE customers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL COLLATE NOCASE,
  phone TEXT,
  email TEXT,
  gstin TEXT,
  address TEXT,
  area TEXT COLLATE NOCASE,
  city TEXT,
  state TEXT,
  pincode TEXT,
  credit_limit_paise INTEGER NOT NULL DEFAULT 0,
  -- Own payment terms: days after each bill, or a day of the next month. 0 / NULL follow the shop's rule.
  credit_days INTEGER NOT NULL DEFAULT 0,
  pay_day INTEGER,
  notes TEXT,
  birthday TEXT,
  anniversary TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  ${STAMPS}
);
CREATE INDEX customers_name ON customers (name);
CREATE INDEX customers_phone ON customers (phone);

CREATE TABLE customer_ledger (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers (id),
  -- Plus: the customer owes more. Minus: the customer paid or was let off. A total below zero is an advance.
  amount_paise INTEGER NOT NULL,
  -- opening, credit_sale, payment, advance, return, write_off, write_off_undone
  kind TEXT NOT NULL,
  invoice_id TEXT,
  method TEXT,
  reference TEXT,
  note TEXT,
  cash_session_id TEXT,
  user_id TEXT,
  at TEXT NOT NULL,
  ${STAMPS}
);
CREATE INDEX customer_ledger_customer ON customer_ledger (customer_id, at);
CREATE INDEX customer_ledger_invoice ON customer_ledger (invoice_id) WHERE invoice_id IS NOT NULL;
${sumTriggers('customer_ledger', 'customer_id', 'amount_paise', 'customer_balances')}

CREATE TABLE supplier_ledger (
  id TEXT PRIMARY KEY,
  supplier_id TEXT NOT NULL REFERENCES suppliers (id),
  -- Plus: the shop owes the supplier more. Minus: the shop paid or returned goods.
  amount_paise INTEGER NOT NULL,
  -- opening, purchase, payment, return
  kind TEXT NOT NULL,
  purchase_id TEXT,
  method TEXT,
  reference TEXT,
  note TEXT,
  user_id TEXT,
  at TEXT NOT NULL,
  ${STAMPS}
);
CREATE INDEX supplier_ledger_supplier ON supplier_ledger (supplier_id, at);
${sumTriggers('supplier_ledger', 'supplier_id', 'amount_paise', 'supplier_balances')}

-- Cash register --------------------------------------------------------------

CREATE TABLE cash_sessions (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  opened_at TEXT NOT NULL,
  opened_by TEXT,
  opening_cash_paise INTEGER NOT NULL DEFAULT 0,
  opening_expected_paise INTEGER,
  opening_counts TEXT,
  closed_at TEXT,
  closed_by TEXT,
  expected_cash_paise INTEGER,
  counted_cash_paise INTEGER,
  closing_counts TEXT,
  float_left_paise INTEGER,
  rest_to TEXT,
  upi_reported_paise INTEGER,
  card_reported_paise INTEGER,
  difference_approved_by TEXT,
  summary_json TEXT,
  notes TEXT,
  -- device_id is the phone the day belongs to.
  ${STAMPS}
);
CREATE UNIQUE INDEX cash_sessions_one_open ON cash_sessions (device_id) WHERE status = 'open' AND deleted_at IS NULL;
CREATE INDEX cash_sessions_opened ON cash_sessions (opened_at);

CREATE TABLE cash_movements (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES cash_sessions (id),
  kind TEXT NOT NULL,
  amount_paise INTEGER NOT NULL,
  reason TEXT NOT NULL,
  note TEXT,
  user_id TEXT,
  user_name TEXT,
  at TEXT NOT NULL,
  cancelled_at TEXT,
  cancelled_by TEXT,
  cancel_reason TEXT,
  ${STAMPS}
);
CREATE INDEX cash_movements_session ON cash_movements (session_id);

-- Bills ----------------------------------------------------------------------

CREATE TABLE bill_sequences (
  id TEXT PRIMARY KEY,
  -- invoice, credit_note, debit_note…
  series TEXT NOT NULL,
  financial_year TEXT NOT NULL,
  last_number INTEGER NOT NULL DEFAULT 0,
  -- device_id is the phone whose series this is; only that phone writes it.
  ${STAMPS}
);
CREATE UNIQUE INDEX bill_sequences_one ON bill_sequences (device_id, series, financial_year);

CREATE TABLE invoices (
  id TEXT PRIMARY KEY,
  number TEXT NOT NULL,
  -- Local date and time the bill was made.
  bill_date TEXT NOT NULL,
  customer_id TEXT REFERENCES customers (id),
  status TEXT NOT NULL,
  payment_method TEXT NOT NULL,
  total_paise INTEGER NOT NULL DEFAULT 0,
  tax_paise INTEGER NOT NULL DEFAULT 0,
  discount_paise INTEGER NOT NULL DEFAULT 0,
  round_off_paise INTEGER NOT NULL DEFAULT 0,
  received_paise INTEGER NOT NULL DEFAULT 0,
  -- What went on the customer's account when the bill was made. What is still due is worked out from customer_ledger.
  credit_paise INTEGER NOT NULL DEFAULT 0,
  igst INTEGER NOT NULL DEFAULT 0,
  loyalty_redeemed INTEGER NOT NULL DEFAULT 0,
  loyalty_discount_paise INTEGER NOT NULL DEFAULT 0,
  loyalty_earned INTEGER NOT NULL DEFAULT 0,
  bill_offer_id TEXT,
  bill_offer_name TEXT,
  bill_offer_discount_paise INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  user_id TEXT,
  user_name TEXT,
  cash_session_id TEXT,
  started_at TEXT,
  ${STAMPS}
);
CREATE UNIQUE INDEX invoices_number ON invoices (number);
CREATE INDEX invoices_date ON invoices (bill_date);
CREATE INDEX invoices_customer ON invoices (customer_id, bill_date);
CREATE INDEX invoices_session ON invoices (cash_session_id);

CREATE TABLE invoice_items (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL REFERENCES invoices (id),
  line_no INTEGER NOT NULL,
  -- NULL for a one-off item that is not in Products.
  product_id TEXT REFERENCES products (id),
  -- As printed on the bill, kept even if the product is renamed later.
  name TEXT NOT NULL,
  unit TEXT,
  hsn TEXT,
  qty_m INTEGER NOT NULL,
  unit_price_paise INTEGER NOT NULL DEFAULT 0,
  mrp_paise INTEGER,
  -- Purchase price at the time of sale, for profit reports.
  cost_paise INTEGER,
  discount_paise INTEGER NOT NULL DEFAULT 0,
  gst_rate REAL NOT NULL DEFAULT 0,
  taxable_paise INTEGER NOT NULL DEFAULT 0,
  tax_paise INTEGER NOT NULL DEFAULT 0,
  total_paise INTEGER NOT NULL DEFAULT 0,
  offer_id TEXT,
  offer_name TEXT,
  offer_discount_paise INTEGER NOT NULL DEFAULT 0,
  offer_units_m INTEGER NOT NULL DEFAULT 0,
  ${STAMPS}
);
CREATE INDEX invoice_items_invoice ON invoice_items (invoice_id, line_no);
CREATE INDEX invoice_items_product ON invoice_items (product_id);

CREATE TABLE invoice_payments (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL REFERENCES invoices (id),
  -- cash, upi, card, cheque, voucher, exchange
  method TEXT NOT NULL,
  amount_paise INTEGER NOT NULL,
  reference TEXT,
  cash_session_id TEXT,
  at TEXT NOT NULL,
  ${STAMPS}
);
CREATE INDEX invoice_payments_invoice ON invoice_payments (invoice_id);
CREATE INDEX invoice_payments_session ON invoice_payments (cash_session_id, method);

CREATE TABLE held_bills (
  id TEXT PRIMARY KEY,
  -- parked: a tab on the sale screen. held: waits in Transactions.
  kind TEXT NOT NULL CHECK (kind IN ('parked', 'held')),
  reference TEXT NOT NULL,
  customer_id TEXT REFERENCES customers (id),
  -- JSON: the bill as it stood on the screen.
  payload TEXT NOT NULL,
  total_paise INTEGER NOT NULL DEFAULT 0,
  user_id TEXT,
  user_name TEXT,
  ${STAMPS}
);
CREATE INDEX held_bills_kind ON held_bills (kind, created_at);

${PARTS.map((part) => part.sql).join('\n')}

-- Kept on this phone only ----------------------------------------------------

CREATE TABLE print_jobs (
  id TEXT PRIMARY KEY,
  -- receipt, label, report…
  kind TEXT NOT NULL,
  printer TEXT NOT NULL,
  title TEXT,
  payload BLOB NOT NULL,
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'done', 'failed', 'dropped')),
  tries INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TEXT NOT NULL,
  done_at TEXT
);
CREATE INDEX print_jobs_status ON print_jobs (status, created_at);

CREATE TABLE backup_log (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL,
  -- made, sent, restored, deleted, failed
  action TEXT NOT NULL,
  -- daily, day_close, manual, before_restore
  kind TEXT,
  file_name TEXT,
  bytes INTEGER,
  error TEXT,
  user_name TEXT
);
CREATE INDEX backup_log_at ON backup_log (at);
`

export const SCHEMA_V1: Migration = { version: 1, name: 'first schema', sql }
