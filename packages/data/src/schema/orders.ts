import { STAMPS, type SchemaPart } from './part'

/* Alteration / stitching orders and estimates (quotations). Neither moves money or stock: they are notes the shop keeps. */
export const ORDERS_PART: SchemaPart = {
  tables: ['alteration_orders', 'estimates'],
  sql: `
-- Alteration and stitching orders ---------------------------------------------

-- A garment taken in to alter or stitch. The charge is only a figure here: the money is taken on a bill.
CREATE TABLE alteration_orders (
  id TEXT PRIMARY KEY,
  -- A-0001: the short number told to the customer. seq is the same number as a count.
  number TEXT NOT NULL,
  seq INTEGER NOT NULL,
  customer_id TEXT REFERENCES customers(id),
  customer_name TEXT NOT NULL,
  customer_phone TEXT,
  -- What is to be done, in the shopkeeper's words.
  work TEXT NOT NULL,
  -- JSON list of name and value, e.g. Length 38. Values are text as written.
  measurements TEXT NOT NULL DEFAULT '[]',
  charge_paise INTEGER NOT NULL DEFAULT 0,
  -- Only a note of what the customer said was paid ahead. The money itself is on a bill or in the customer's account.
  advance_noted_paise INTEGER NOT NULL DEFAULT 0,
  -- The local day it was promised for: 2026-12-31.
  promised_day TEXT NOT NULL,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'ready', 'delivered', 'cancelled')),
  ready_at TEXT,
  ready_by TEXT,
  delivered_at TEXT,
  delivered_by TEXT,
  cancelled_at TEXT,
  cancelled_by TEXT,
  cancel_reason TEXT,
  -- Set when the charge was put on a bill. The bill may be unknown (billed by hand).
  billed INTEGER NOT NULL DEFAULT 0 CHECK (billed IN (0, 1)),
  invoice_id TEXT REFERENCES invoices(id),
  billed_at TEXT,
  user_id TEXT,
  user_name TEXT,
  ${STAMPS}
);
CREATE INDEX alteration_orders_status ON alteration_orders (status, promised_day);
CREATE INDEX alteration_orders_seq ON alteration_orders (seq);
CREATE INDEX alteration_orders_customer ON alteration_orders (customer_id);

-- Estimates ---------------------------------------------------------------------

-- A quotation: the bill screen's contents with a number. No stock, no money, no GST until it is made into a bill.
CREATE TABLE estimates (
  id TEXT PRIMARY KEY,
  -- E-0001. seq is the same number as a count.
  number TEXT NOT NULL,
  seq INTEGER NOT NULL,
  customer_id TEXT REFERENCES customers(id),
  customer_name TEXT,
  customer_phone TEXT,
  -- The bill as it stood on the screen (JSON). Only the bill screen knows its shape.
  payload TEXT NOT NULL,
  total_paise INTEGER NOT NULL DEFAULT 0,
  item_count INTEGER NOT NULL DEFAULT 0,
  -- The last local day the prices are promised for; empty when no day was given.
  valid_until TEXT,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'billed', 'cancelled')),
  invoice_id TEXT REFERENCES invoices(id),
  billed_at TEXT,
  cancelled_at TEXT,
  cancel_reason TEXT,
  user_id TEXT,
  user_name TEXT,
  ${STAMPS}
);
CREATE INDEX estimates_status ON estimates (status, valid_until);
CREATE INDEX estimates_seq ON estimates (seq);
`,
}
