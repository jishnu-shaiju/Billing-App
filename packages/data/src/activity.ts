import { insertRow, type Actor, type Ctx } from './context'
import type { SqlValue } from './driver'

/* The log of who did what. Written in the same transaction as the change it describes. */

export interface ActivityEntry {
  id: string
  at: string
  userId: string | null
  userName: string | null
  action: string
  details: unknown
  important: boolean
  deviceId: string
}

export async function logActivity(ctx: Ctx, actor: Actor | null, action: string, details?: unknown, important = false): Promise<string> {
  return insertRow(ctx, 'activity_logs', {
    at: ctx.now().toISOString(),
    user_id: actor?.id ?? null,
    user_name: actor?.name ?? null,
    action,
    details: details === undefined ? null : JSON.stringify(details),
    important: important ? 1 : 0,
  })
}

export interface ActivityFilter {
  from?: string
  to?: string
  userId?: string
  /** The start of the action name, e.g. "products" for every product action. */
  area?: string
  importantOnly?: boolean
  search?: string
  limit?: number
  offset?: number
}

function parse(value: string | null): unknown {
  if (value === null) return null
  try {
    return JSON.parse(value)
  } catch {
    return value
  }
}

export async function searchActivity(ctx: Ctx, filter: ActivityFilter = {}): Promise<ActivityEntry[]> {
  const where = ['deleted_at IS NULL']
  const params: SqlValue[] = []
  if (filter.from) { where.push('at >= ?'); params.push(filter.from) }
  if (filter.to) { where.push('at < ?'); params.push(filter.to) }
  if (filter.userId) { where.push('user_id = ?'); params.push(filter.userId) }
  if (filter.area) { where.push("action LIKE ? ESCAPE '\\'"); params.push(`${filter.area.replace(/[\\%_]/g, '\\$&')}%`) }
  if (filter.importantOnly) where.push('important = 1')
  if (filter.search?.trim()) {
    const like = `%${filter.search.trim().replace(/[\\%_]/g, '\\$&')}%`
    where.push("(action LIKE ? ESCAPE '\\' OR details LIKE ? ESCAPE '\\' OR user_name LIKE ? ESCAPE '\\')")
    params.push(like, like, like)
  }
  const limit = Math.min(Math.max(Math.floor(filter.limit ?? 100), 1), 500)
  const offset = Math.max(Math.floor(filter.offset ?? 0), 0)
  const rows = await ctx.db.all<{ id: string; at: string; user_id: string | null; user_name: string | null; action: string; details: string | null; important: number; device_id: string }>(
    `SELECT id, at, user_id, user_name, action, details, important, device_id FROM activity_logs WHERE ${where.join(' AND ')} ORDER BY at DESC, id DESC LIMIT ? OFFSET ?`,
    [...params, limit, offset],
  )
  return rows.map((r) => ({ id: r.id, at: r.at, userId: r.user_id, userName: r.user_name, action: r.action, details: parse(r.details), important: r.important === 1, deviceId: r.device_id }))
}
