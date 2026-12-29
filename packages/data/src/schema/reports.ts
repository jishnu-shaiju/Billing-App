import { STAMPS, type SchemaPart } from './part'

/*
 * Saved reports and the choices remembered for the accountant's files.
 *
 * A saved report is a report with its quick date range, kept under a name so
 * it runs again with one tap. With a schedule it is also written as a file
 * beside the backups, the first time the app is opened in that day, week or
 * month.
 */
export const REPORTS_PART: SchemaPart = {
  tables: ['saved_reports', 'tally_choices'],
  sql: `
-- Reports kept under a name -----------------------------------------------------

CREATE TABLE saved_reports (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL COLLATE NOCASE,
  -- The report's id in the list of reports (sales-daily, gst-rates and so on).
  report_id TEXT NOT NULL,
  -- today, yesterday, thisWeek, lastWeek, thisMonth, lastMonth, thisQuarter, lastQuarter, thisYear, lastYear
  preset TEXT NOT NULL,
  schedule TEXT NOT NULL DEFAULT 'none' CHECK (schedule IN ('none', 'daily', 'weekly', 'monthly')),
  format TEXT NOT NULL DEFAULT 'xlsx' CHECK (format IN ('xlsx', 'csv')),
  -- The last time the scheduled file was written, its name, and what went wrong the last time it could not be written.
  last_run_at TEXT,
  last_file TEXT,
  last_error TEXT,
  user_id TEXT,
  user_name TEXT,
  ${STAMPS}
);
CREATE UNIQUE INDEX saved_reports_name ON saved_reports (name) WHERE deleted_at IS NULL;

-- The Tally export's choices: how sales are written, and the shop's own ledger names in Tally.
-- One row per choice: sales, parties, or ledger.cash, ledger.upi and so on.
CREATE TABLE tally_choices (
  id TEXT PRIMARY KEY,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  ${STAMPS}
);
CREATE UNIQUE INDEX tally_choices_key ON tally_choices (key) WHERE deleted_at IS NULL;
`,
}
