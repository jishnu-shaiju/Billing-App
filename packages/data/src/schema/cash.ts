import { STAMPS, type SchemaPart } from './part'

/*
 * Expenses. The cash register's own tables (cash_sessions, cash_movements)
 * are in v1.ts.
 *
 * An expense paid from the drawer while a day is open also has one
 * cash_movements row (cash out), named in cash_movement_id. The drawer sum is
 * worked out from cash_movements only, so the expense is counted once there;
 * the profit report reads this table only, so it is counted once there too.
 */
export const CASH_PART: SchemaPart = {
  tables: ['expense_categories', 'expenses'],
  sql: `
CREATE TABLE expense_categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  -- The most the shop wants to spend on this in a month. 0: no limit.
  monthly_limit_paise INTEGER NOT NULL DEFAULT 0,
  -- app, or vyapar for a category brought in from Vyapar (source_ref is its id there).
  source TEXT NOT NULL DEFAULT 'app',
  source_ref TEXT,
  ${STAMPS}
);
CREATE UNIQUE INDEX expense_categories_name ON expense_categories (name COLLATE NOCASE) WHERE deleted_at IS NULL;

CREATE TABLE expenses (
  id TEXT PRIMARY KEY,
  -- The local day the money was spent, YYYY-MM-DD.
  expense_date TEXT NOT NULL,
  category_id TEXT NOT NULL REFERENCES expense_categories (id),
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  -- drawer: cash from the shop's drawer. owner: the owner's own pocket. bank, upi: not cash.
  paid_from TEXT NOT NULL CHECK (paid_from IN ('drawer', 'owner', 'bank', 'upi')),
  note TEXT,
  user_id TEXT,
  user_name TEXT,
  -- Set when it was paid from the drawer during an open day.
  cash_session_id TEXT,
  cash_movement_id TEXT,
  -- app, or vyapar for an expense brought in from Vyapar (source_ref is its id there).
  source TEXT NOT NULL DEFAULT 'app',
  source_ref TEXT,
  -- Why it was removed, when deleted_at is set.
  delete_reason TEXT,
  at TEXT NOT NULL,
  ${STAMPS}
);
CREATE INDEX expenses_date ON expenses (expense_date);
CREATE INDEX expenses_session ON expenses (cash_session_id) WHERE cash_session_id IS NOT NULL;
CREATE INDEX expenses_movement ON expenses (cash_movement_id) WHERE cash_movement_id IS NOT NULL;
-- Bringing the same file in twice must not make a second copy, even of an expense removed since.
CREATE UNIQUE INDEX expenses_source ON expenses (source, source_ref) WHERE source_ref IS NOT NULL;
`,
}
