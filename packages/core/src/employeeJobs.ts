import { EMPLOYEE_JOBS, type EmployeeJob } from './types'

/**
 * A person has one main job (pay, reports, scorecard) and may also work in
 * other jobs ("Also works as"): those count for filters, the delivery staff
 * list and covering the till on the roster.
 */

/** The job a new employee gets when none is chosen: by the role of their login. */
export const jobForRole = (role: 'Admin' | 'Manager' | 'Cashier'): EmployeeJob => (role === 'Cashier' ? 'cashier' : role === 'Manager' ? 'manager' : 'other')

/** Jobs that can stand at the till. */
export const TILL_JOBS: ReadonlySet<EmployeeJob> = new Set<EmployeeJob>(['cashier', 'manager'])

const isJob = (value: unknown): value is EmployeeJob => (EMPLOYEE_JOBS as readonly string[]).includes(String(value))

/** The other jobs to keep: known jobs, each once, in the usual order, without the main job and "Other". */
export function cleanOtherJobs(input: unknown, mainJob: string): EmployeeJob[] {
  const list = Array.isArray(input) ? input : typeof input === 'string' ? input.split(',') : []
  const wanted = new Set(list.map((value) => String(value).trim()).filter(isJob))
  return EMPLOYEE_JOBS.filter((job) => job !== mainJob && job !== 'other' && wanted.has(job))
}

/** Stored as "packer,delivery". */
export const otherJobsText = (jobs: EmployeeJob[]) => jobs.join(',')

/** Whether the person works in this job, as the main job or one of the others. */
export function doesJob(person: { job: string; otherJobs?: readonly string[] }, job: string): boolean {
  return person.job === job || Boolean(person.otherJobs?.includes(job))
}

/** Whether the person can cover the till (main or other job is Cashier or Manager). */
export function canWorkTill(person: { job: string; otherJobs?: readonly string[] }): boolean {
  return [person.job, ...(person.otherJobs ?? [])].some((job) => TILL_JOBS.has(job as EmployeeJob))
}

/** What a monthly target counts for a main job: sales in rupees at the till, deliveries made, or orders packed; null = no target for that job. */
export function targetUnitOf(job: string): 'sales' | 'delivered' | 'packed' | null {
  if (job === 'cashier' || job === 'manager') return 'sales'
  if (job === 'delivery') return 'delivered'
  if (job === 'packer') return 'packed'
  return null
}
