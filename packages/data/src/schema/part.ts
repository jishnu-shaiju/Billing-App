/*
 * Schema version 1 is written in parts, one per area of the shop. Each part
 * lists its tables (all shop records, synced in phase two) and their SQL.
 * Every table in a part follows the rules at the top of v1.ts.
 */
export interface SchemaPart {
  /** Shop tables this part adds, in an order in which a row's references already exist. */
  tables: readonly string[]
  sql: string
}

/** The four columns every shop table ends with. */
export const STAMPS = `created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  device_id TEXT NOT NULL`
