import { STAMPS, type SchemaPart } from './part'

/* Customer credit follow-up: the shop's credit rules, promises to pay, reminders sent, and which ledger rows were taken back. */
export const CREDIT_PART: SchemaPart = {
  tables: ['credit_rules', 'customer_promises', 'customer_reminders', 'customer_ledger_undos'],
  sql: `
-- Customer credit follow-up ---------------------------------------------------

-- The shop's credit rules. One row (the newest that is not deleted is used).
CREATE TABLE credit_rules (
  id TEXT PRIMARY KEY,
  -- Days a customer has to pay a credit bill when they have no terms of their own.
  default_days INTEGER NOT NULL DEFAULT 30,
  -- New credit is stopped once the oldest overdue bill is this many days late. 0: never stopped.
  block_days INTEGER NOT NULL DEFAULT 0,
  -- A customer reminded within this many days is not due for another reminder.
  reminder_gap_days INTEGER NOT NULL DEFAULT 7,
  ${STAMPS}
);

-- A customer said they will pay (amount_paise above 0), or only a day to call again (0).
CREATE TABLE customer_promises (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers (id),
  amount_paise INTEGER NOT NULL DEFAULT 0,
  -- Local day, YYYY-MM-DD.
  promise_date TEXT NOT NULL,
  note TEXT,
  -- open, done, cancelled, replaced (a newer promise took its place)
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'cancelled', 'replaced')),
  user_id TEXT,
  user_name TEXT,
  at TEXT NOT NULL,
  closed_at TEXT,
  ${STAMPS}
);
CREATE INDEX customer_promises_customer ON customer_promises (customer_id, status);

-- A dues reminder that was sent through the share sheet.
CREATE TABLE customer_reminders (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers (id),
  -- gentle, firm, final
  level TEXT NOT NULL,
  language TEXT NOT NULL DEFAULT 'en',
  -- What the customer owed when it was sent.
  owed_paise INTEGER NOT NULL DEFAULT 0,
  user_id TEXT,
  user_name TEXT,
  at TEXT NOT NULL,
  ${STAMPS}
);
CREATE INDEX customer_reminders_customer ON customer_reminders (customer_id, at);

-- A payment entered by mistake, or a write-off, that was taken back. The ledger row itself is never changed:
-- undo_ledger_id is the opposite row that was added. Both rows are left out when bills are aged.
CREATE TABLE customer_ledger_undos (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers (id),
  ledger_id TEXT NOT NULL REFERENCES customer_ledger (id),
  undo_ledger_id TEXT NOT NULL REFERENCES customer_ledger (id),
  -- payment, write_off
  kind TEXT NOT NULL,
  reason TEXT,
  user_id TEXT,
  user_name TEXT,
  at TEXT NOT NULL,
  ${STAMPS}
);
CREATE UNIQUE INDEX customer_ledger_undos_row ON customer_ledger_undos (ledger_id) WHERE deleted_at IS NULL;
CREATE INDEX customer_ledger_undos_customer ON customer_ledger_undos (customer_id);
`,
}
