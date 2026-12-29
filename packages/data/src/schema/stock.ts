import { STAMPS, type SchemaPart } from './part'

/*
 * Stock counts, repacking, festival seasons, expiry batches and "shelf empty"
 * marks.
 *
 * None of these tables holds a stock number that is used as the stock: the
 * stock on hand is still only the sum of stock_movements (v1.ts). A count or
 * a repack is the paper behind the movements it wrote.
 */
export const STOCK_PART: SchemaPart = {
  tables: ['stock_counts', 'stock_count_lines', 'repacks', 'festival_seasons', 'product_batches', 'shelf_flags'],
  sql: `
-- Stock work ------------------------------------------------------------------

CREATE TABLE stock_counts (
  id TEXT PRIMARY KEY,
  -- all, category or shelf
  scope TEXT NOT NULL CHECK (scope IN ('all', 'category', 'shelf')),
  -- The category's id or the shelf's name, and the words shown for it.
  scope_value TEXT,
  scope_name TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'finished', 'cancelled')),
  started_at TEXT NOT NULL,
  user_id TEXT,
  user_name TEXT,
  finished_at TEXT,
  finished_by TEXT,
  -- Filled when the count is finished: lines that were short or over, and their worth at purchase price.
  lines_counted INTEGER NOT NULL DEFAULT 0,
  lines_short INTEGER NOT NULL DEFAULT 0,
  lines_over INTEGER NOT NULL DEFAULT 0,
  short_paise INTEGER NOT NULL DEFAULT 0,
  over_paise INTEGER NOT NULL DEFAULT 0,
  ${STAMPS}
);
CREATE INDEX stock_counts_status ON stock_counts (status, started_at);

CREATE TABLE stock_count_lines (
  id TEXT PRIMARY KEY,
  count_id TEXT NOT NULL REFERENCES stock_counts (id),
  product_id TEXT NOT NULL REFERENCES products (id),
  -- What the person counted, and what the records said at that moment.
  counted_m INTEGER NOT NULL,
  expected_m INTEGER NOT NULL,
  -- Purchase price at the time, to value what is short or over.
  cost_paise INTEGER NOT NULL DEFAULT 0,
  -- A sale or purchase after this moment means the line must be counted again.
  counted_at TEXT NOT NULL,
  user_id TEXT,
  -- The stock movement written for the difference when the count was finished.
  movement_id TEXT,
  ${STAMPS}
);
CREATE UNIQUE INDEX stock_count_lines_one ON stock_count_lines (count_id, product_id) WHERE deleted_at IS NULL;

CREATE TABLE repacks (
  id TEXT PRIMARY KEY,
  -- The bulk product used up and the pack product made.
  source_product_id TEXT NOT NULL REFERENCES products (id),
  target_product_id TEXT NOT NULL REFERENCES products (id),
  source_m INTEGER NOT NULL,
  packs_m INTEGER NOT NULL,
  -- How much bulk one pack holds; NULL when it was not given.
  per_pack_m INTEGER,
  loss_m INTEGER NOT NULL DEFAULT 0,
  cost_per_pack_paise INTEGER NOT NULL DEFAULT 0,
  -- The pack's purchase price before and after, when this repack changed it (NULL: left alone).
  old_cost_paise INTEGER,
  new_cost_paise INTEGER,
  note TEXT,
  user_id TEXT,
  user_name TEXT,
  at TEXT NOT NULL,
  undone_at TEXT,
  undone_by TEXT,
  ${STAMPS}
);
CREATE INDEX repacks_at ON repacks (at);

CREATE TABLE festival_seasons (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  -- First and last day, YYYY-MM-DD.
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  -- 40 = sells 40% more in these days. -20 = 20% less.
  extra_percent INTEGER NOT NULL,
  -- Only this category, or every product when NULL.
  category_id TEXT REFERENCES categories (id),
  ${STAMPS}
);
CREATE INDEX festival_seasons_days ON festival_seasons (start_date, end_date);

CREATE TABLE product_batches (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products (id),
  -- purchase: goods that came in. shelf: a date somebody read off the shelf.
  source TEXT NOT NULL DEFAULT 'purchase' CHECK (source IN ('purchase', 'shelf')),
  batch_no TEXT,
  -- YYYY-MM-DD. NULL for goods that came without a date (they still take up stock when batches are worked out).
  expiry_date TEXT,
  -- How much came in, or how much was seen on the shelf (NULL: not said).
  received_m INTEGER,
  -- The day the goods came in or the shelf was looked at (YYYY-MM-DD).
  received_date TEXT NOT NULL,
  cost_paise INTEGER,
  -- The record it came from, e.g. purchases + the purchase's id.
  ref_table TEXT,
  ref_id TEXT,
  user_id TEXT,
  user_name TEXT,
  ${STAMPS}
);
CREATE INDEX product_batches_product ON product_batches (product_id, received_date);
CREATE INDEX product_batches_ref ON product_batches (ref_table, ref_id);

CREATE TABLE shelf_flags (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products (id),
  at TEXT NOT NULL,
  user_id TEXT,
  user_name TEXT,
  -- Filled when the shelf was refilled.
  resolved_at TEXT,
  resolved_by TEXT,
  ${STAMPS}
);
CREATE UNIQUE INDEX shelf_flags_open ON shelf_flags (product_id) WHERE resolved_at IS NULL AND deleted_at IS NULL;
`,
}
