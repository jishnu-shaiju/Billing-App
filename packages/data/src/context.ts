import type { Device } from './device'
import type { SqlDriver, SqlValue } from './driver'
import { newId } from './ids'

/*
 * What every query needs: the database (or the transaction it is part of),
 * this phone, and the clock. Screens get a Ctx from openShop() and never see
 * SQL.
 */
export interface Ctx {
  db: SqlDriver
  device: Device
  now: () => Date
}

/** Who is doing it, for the activity log and the "by" columns. */
export interface Actor {
  id: string | null
  name: string
}

/**
 * A message that can be shown to the person as it is. `template` is the
 * English sentence with {placeholders}; a screen translates the template and
 * then fills in `vars`, so names and amounts survive the translation.
 */
export class ShopError extends Error {
  readonly template: string
  readonly vars: Record<string, string | number> | undefined
  constructor(template: string, vars?: Record<string, string | number>) {
    super(vars ? template.replace(/\{(\w+)\}/g, (whole, name: string) => (name in vars ? String(vars[name]) : whole)) : template)
    this.name = 'ShopError'
    this.template = template
    this.vars = vars
  }
}

/** The same context inside a transaction. */
export const within = (ctx: Ctx, tx: SqlDriver): Ctx => ({ ...ctx, db: tx })

export function inTransaction<T>(ctx: Ctx, work: (inner: Ctx) => Promise<T>): Promise<T> {
  return ctx.db.transaction((tx) => work(within(ctx, tx)))
}

const NAME = /^[a-z_][a-z0-9_]*$/
function checked(name: string): string {
  if (!NAME.test(name)) throw new Error(`Bad table or column name: ${name}`)
  return name
}

export type Values = Record<string, SqlValue | undefined>

/** Adds a row with a new id and the stamps. Returns the id. */
export async function insertRow(ctx: Ctx, table: string, values: Values, id: string = newId(ctx.now().getTime())): Promise<string> {
  const at = ctx.now().toISOString()
  const row: Values = { ...values, id, created_at: at, updated_at: at, device_id: ctx.device.id }
  const columns = Object.keys(row).filter((c) => row[c] !== undefined)
  await ctx.db.run(
    `INSERT INTO ${checked(table)} (${columns.map(checked).join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
    columns.map((c) => row[c] as SqlValue),
  )
  return id
}

/** Changes the given columns of a row that is not deleted. False when there is no such row. */
export async function updateRow(ctx: Ctx, table: string, id: string, values: Values): Promise<boolean> {
  const columns = Object.keys(values).filter((c) => values[c] !== undefined)
  if (columns.length === 0) return true
  const result = await ctx.db.run(
    `UPDATE ${checked(table)} SET ${columns.map((c) => `${checked(c)} = ?`).join(', ')}, updated_at = ?, device_id = ? WHERE id = ? AND deleted_at IS NULL`,
    [...columns.map((c) => values[c] as SqlValue), ctx.now().toISOString(), ctx.device.id, id],
  )
  return result.changes > 0
}

/** Marks a row deleted. Shop records are never really removed. */
export async function softDelete(ctx: Ctx, table: string, id: string): Promise<boolean> {
  const at = ctx.now().toISOString()
  const result = await ctx.db.run(`UPDATE ${checked(table)} SET deleted_at = ?, updated_at = ?, device_id = ? WHERE id = ? AND deleted_at IS NULL`, [at, at, ctx.device.id, id])
  return result.changes > 0
}

export const bool = (value: unknown): 0 | 1 => (value ? 1 : 0)
export const text = (value: unknown): string | null => {
  const trimmed = String(value ?? '').trim()
  return trimmed === '' ? null : trimmed
}
