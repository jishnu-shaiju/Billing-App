import type { Ctx } from './context'
import { newId } from './ids'

/*
 * The print queue. A sale is saved first; its receipt is then a job here. If
 * the printer is off or asleep the job waits and can be sent again, so a
 * printer never blocks a sale. Kept on this phone only (not shop records):
 * finished jobs are really removed after a while.
 */

export type PrintJobStatus = 'waiting' | 'done' | 'failed' | 'dropped'

export interface PrintJob {
  id: string
  kind: string
  /** The printer's address. */
  printer: string
  title: string | null
  payload: Uint8Array
  status: PrintJobStatus
  tries: number
  lastError: string | null
  createdAt: string
  doneAt: string | null
}

export type PrintJobInfo = Omit<PrintJob, 'payload'>

interface Row { id: string; kind: string; printer: string; title: string | null; payload?: Uint8Array; status: PrintJobStatus; tries: number; last_error: string | null; created_at: string; done_at: string | null }
const info = (r: Row): PrintJobInfo => ({ id: r.id, kind: r.kind, printer: r.printer, title: r.title, status: r.status, tries: r.tries, lastError: r.last_error, createdAt: r.created_at, doneAt: r.done_at })
const COLUMNS = 'id, kind, printer, title, status, tries, last_error, created_at, done_at'

export async function addPrintJob(ctx: Ctx, job: { kind: string; printer: string; title?: string | null; payload: Uint8Array }): Promise<string> {
  const id = newId(ctx.now().getTime())
  await ctx.db.run("INSERT INTO print_jobs (id, kind, printer, title, payload, status, created_at) VALUES (?, ?, ?, ?, ?, 'waiting', ?)", [id, job.kind, job.printer, job.title ?? null, job.payload, ctx.now().toISOString()])
  return id
}

export async function getPrintJob(ctx: Ctx, id: string): Promise<PrintJob | null> {
  const row = await ctx.db.get<Row>(`SELECT ${COLUMNS}, payload FROM print_jobs WHERE id = ?`, [id])
  return row ? { ...info(row), payload: Uint8Array.from(row.payload as Uint8Array) } : null
}

/** Jobs that have not printed (waiting or failed), oldest first. */
export async function pendingPrintJobs(ctx: Ctx): Promise<PrintJobInfo[]> {
  return (await ctx.db.all<Row>(`SELECT ${COLUMNS} FROM print_jobs WHERE status IN ('waiting', 'failed') ORDER BY created_at, id`)).map(info)
}

export async function printJobDone(ctx: Ctx, id: string): Promise<void> {
  await ctx.db.run("UPDATE print_jobs SET status = 'done', tries = tries + 1, last_error = NULL, done_at = ? WHERE id = ?", [ctx.now().toISOString(), id])
}

export async function printJobFailed(ctx: Ctx, id: string, error: string): Promise<void> {
  await ctx.db.run("UPDATE print_jobs SET status = 'failed', tries = tries + 1, last_error = ? WHERE id = ?", [error.slice(0, 300), id])
}

/** The person chose not to print it after all. */
export async function dropPrintJob(ctx: Ctx, id: string): Promise<void> {
  await ctx.db.run("UPDATE print_jobs SET status = 'dropped', done_at = ? WHERE id = ? AND status IN ('waiting', 'failed')", [ctx.now().toISOString(), id])
}

/** Removes printed and dropped jobs older than `days` (the receipt can always be printed again from the bill). */
export async function clearOldPrintJobs(ctx: Ctx, days = 3): Promise<number> {
  const before = new Date(ctx.now().getTime() - days * 86_400_000).toISOString()
  return (await ctx.db.run("DELETE FROM print_jobs WHERE status IN ('done', 'dropped') AND created_at < ?", [before])).changes
}
