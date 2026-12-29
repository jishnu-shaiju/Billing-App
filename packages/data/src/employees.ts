/*
 * Employees: people, clock-in, attendance, roster, leave, advances and pay.
 * The parts are in ./employees/.
 *
 * Not kept yet: a person's photo and their papers (scans of ID cards). The
 * ID proof is kept as its kind and number only, and of an Aadhaar number
 * only the last four digits.
 */
export * from './employees/people'
export * from './employees/time'
export * from './employees/pay'
export * from './employees/sheets'

/**
 * Who may call what. The functions check this themselves (they look the
 * actor up in `users`), and the screens should hide what a person cannot do.
 *
 * - anyone: only clockPeople and clockWithPin (a person's own PIN).
 * - staff: a Manager, an Admin, or a Cashier given the "employees" extra
 *   permission ("Look after staff").
 * - pay: a Manager or an Admin only. The reading functions listed under pay
 *   show pay, so the screen that calls them must be gated the same way.
 */
export const EMPLOYEE_GATES = {
  anyone: ['clockPeople', 'clockWithPin'],
  staff: [
    'saveEmployee', 'setClockPin', 'saveAttendance', 'removeAttendance', 'saveStaffShift', 'saveHoliday', 'removeHoliday', 'saveLeave', 'removeLeave', 'setRoster', 'copyRosterWeek',
    'recordAdvance', 'giveAdvanceToMany', 'reviewStaffAlert',
    // Reading, not checked inside: gate the screen.
    'listEmployees', 'getEmployee', 'listAttendance', 'attendanceRegister', 'listStaffShifts', 'rosterWeek', 'listHolidays', 'listLeave', 'leaveBalances', 'listAdvances', 'staffScorecard',
    'staffAlerts', 'listAlertReviews',
  ],
  pay: [
    'linkLogin', 'leaveJob', 'rejoinEmployee', 'savePayRules', 'giveBonusToMany', 'removeBonus', 'paySalary', 'cancelSalaryPayment',
    // Reading, not checked inside: gate the screen.
    'staffLogins', 'leavingCheck', 'getPayRules', 'listBonuses', 'salarySheet', 'listSalaryPayments', 'salaryPaid', 'advancesGiven', 'advancesPaidBack',
  ],
} as const
