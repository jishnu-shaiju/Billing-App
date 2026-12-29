import { STAMPS, type SchemaPart } from './part'

/*
 * Employees, attendance and pay.
 *
 * Times a person clocked in and out are kept as UTC moments, and next to
 * them the local day the shop's clock showed (work_day), so a month can be
 * read without asking SQLite what the phone's time zone is.
 *
 * Money given to staff (salary, advances) is recorded here with how it was
 * paid. The cash register's tables are not written from here.
 */
export const STAFF_PART: SchemaPart = {
  tables: [
    'employees', 'staff_shifts', 'staff_attendance', 'staff_roster', 'staff_holidays', 'staff_leave', 'staff_advances', 'staff_bonuses', 'salary_payments', 'staff_pay_rules',
    'staff_alert_reviews',
  ],
  sql: `
CREATE TABLE employees (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT,
  -- Main job: cashier, packer, delivery, helper, manager, other.
  job TEXT NOT NULL,
  -- Other jobs they also work in, as "packer,helper".
  other_jobs TEXT,
  -- Local days, YYYY-MM-DD.
  joined_on TEXT,
  left_on TEXT,
  leave_reason TEXT,
  emergency_contact TEXT,
  -- Their usual day, as 09:00 and 18:00. Empty: no late mark and no overtime.
  day_start TEXT,
  day_end TEXT,
  notes TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  -- Their login, if they have one. One login belongs to one person.
  user_id TEXT REFERENCES users (id),
  -- bcrypt hash of the PIN for clocking in.
  pin_hash TEXT,
  pay_type TEXT NOT NULL DEFAULT 'monthly' CHECK (pay_type IN ('monthly', 'daily')),
  pay_rate_paise INTEGER NOT NULL DEFAULT 0,
  -- For each hour past the planned day. 0: no overtime pay.
  overtime_rate_paise INTEGER NOT NULL DEFAULT 0,
  leave_per_year INTEGER NOT NULL DEFAULT 12,
  -- aadhaar, voter, licence, pan, other. Of an Aadhaar number only the last four digits are kept.
  id_type TEXT,
  id_number TEXT,
  -- Sales to reach in a month, and what is added to that month's salary when reached. 0: no target.
  target_goal_paise INTEGER NOT NULL DEFAULT 0,
  target_incentive_paise INTEGER NOT NULL DEFAULT 0,
  ${STAMPS}
);
CREATE UNIQUE INDEX employees_user ON employees (user_id) WHERE user_id IS NOT NULL AND deleted_at IS NULL;

CREATE TABLE staff_shifts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  -- A shift the roster has used is stopped, not removed.
  active INTEGER NOT NULL DEFAULT 1,
  ${STAMPS}
);

CREATE TABLE staff_attendance (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees (id),
  -- The local day of the clock-in, YYYY-MM-DD.
  work_day TEXT NOT NULL,
  clock_in TEXT NOT NULL,
  clock_out TEXT,
  -- pin: the person clocked in. manager: entered or corrected by a manager, with the reason in note.
  source TEXT NOT NULL DEFAULT 'pin',
  note TEXT,
  edited_by TEXT,
  ${STAMPS}
);
CREATE INDEX staff_attendance_day ON staff_attendance (work_day);
CREATE INDEX staff_attendance_person ON staff_attendance (employee_id, work_day);

CREATE TABLE staff_roster (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees (id),
  day TEXT NOT NULL,
  -- No shift: a day off.
  shift_id TEXT REFERENCES staff_shifts (id),
  ${STAMPS}
);
CREATE UNIQUE INDEX staff_roster_one ON staff_roster (employee_id, day) WHERE deleted_at IS NULL;
CREATE INDEX staff_roster_day ON staff_roster (day);

CREATE TABLE staff_holidays (
  id TEXT PRIMARY KEY,
  day TEXT NOT NULL,
  name TEXT NOT NULL,
  ${STAMPS}
);
CREATE UNIQUE INDEX staff_holidays_day ON staff_holidays (day) WHERE deleted_at IS NULL;

CREATE TABLE staff_leave (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees (id),
  from_day TEXT NOT NULL,
  to_day TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('paid', 'sick', 'unpaid')),
  note TEXT,
  user_name TEXT,
  ${STAMPS}
);
CREATE INDEX staff_leave_person ON staff_leave (employee_id, from_day);

CREATE TABLE staff_advances (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees (id),
  -- advance: given to the person. repaid: they paid it back. deducted: taken off a salary.
  kind TEXT NOT NULL CHECK (kind IN ('advance', 'repaid', 'deducted')),
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  -- cash, upi or bank. salary for a deduction.
  method TEXT NOT NULL,
  note TEXT,
  -- The local day, YYYY-MM-DD.
  entry_date TEXT NOT NULL,
  at TEXT NOT NULL,
  -- For a deduction: the salary it was taken off (salary_payments.id).
  salary_payment_id TEXT,
  user_id TEXT,
  user_name TEXT,
  ${STAMPS}
);
CREATE INDEX staff_advances_person ON staff_advances (employee_id, at);
CREATE INDEX staff_advances_date ON staff_advances (entry_date);

CREATE TABLE staff_bonuses (
  id TEXT PRIMARY KEY,
  -- YYYY-MM. Paid with that month's salary.
  month TEXT NOT NULL,
  employee_id TEXT NOT NULL REFERENCES employees (id),
  name TEXT NOT NULL,
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  user_name TEXT,
  ${STAMPS}
);
CREATE INDEX staff_bonuses_month ON staff_bonuses (month, employee_id);

CREATE TABLE salary_payments (
  id TEXT PRIMARY KEY,
  month TEXT NOT NULL,
  employee_id TEXT NOT NULL REFERENCES employees (id),
  base_paise INTEGER NOT NULL DEFAULT 0,
  overtime_paise INTEGER NOT NULL DEFAULT 0,
  -- Bonuses given to many people for the month (staff_bonuses), and one typed when paying.
  run_bonus_paise INTEGER NOT NULL DEFAULT 0,
  bonus_paise INTEGER NOT NULL DEFAULT 0,
  incentive_paise INTEGER NOT NULL DEFAULT 0,
  late_cut_paise INTEGER NOT NULL DEFAULT 0,
  advance_deducted_paise INTEGER NOT NULL DEFAULT 0,
  other_deducted_paise INTEGER NOT NULL DEFAULT 0,
  -- What was handed over.
  net_paise INTEGER NOT NULL DEFAULT 0,
  method TEXT NOT NULL CHECK (method IN ('cash', 'upi', 'bank')),
  note TEXT,
  -- The local day it was paid, YYYY-MM-DD.
  paid_on TEXT NOT NULL,
  at TEXT NOT NULL,
  user_id TEXT,
  user_name TEXT,
  -- Why it was taken back, when deleted_at is set.
  delete_reason TEXT,
  ${STAMPS}
);
CREATE UNIQUE INDEX salary_payments_one ON salary_payments (month, employee_id) WHERE deleted_at IS NULL;
CREATE INDEX salary_payments_paid ON salary_payments (paid_on);

-- One row: the late rule of the salary sheet.
CREATE TABLE staff_pay_rules (
  id TEXT PRIMARY KEY,
  -- This many late days in a month cost one cut. 0: no cut.
  late_every INTEGER NOT NULL DEFAULT 0,
  -- One cut is this many half days of pay: 1 or 2.
  cut_half_days INTEGER NOT NULL DEFAULT 1,
  ${STAMPS}
);

CREATE TABLE staff_alert_reviews (
  id TEXT PRIMARY KEY,
  -- employee id, a colon, the kind of alert.
  alert_key TEXT NOT NULL,
  employee_id TEXT NOT NULL REFERENCES employees (id),
  note TEXT NOT NULL,
  user_name TEXT,
  at TEXT NOT NULL,
  ${STAMPS}
);
CREATE INDEX staff_alert_reviews_key ON staff_alert_reviews (alert_key, at);
`,
}
