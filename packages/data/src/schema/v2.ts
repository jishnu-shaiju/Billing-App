import type { Migration } from '../migrate'
import { ORDERS_PART } from './orders'
import { PHOTOS_PART } from './photos'

/*
 * Schema version 2: what was added after the app first reached the shop's
 * phone. Only new tables; nothing of version 1 is changed, so a phone that
 * already has data gains these on its next start and loses nothing.
 */
const PARTS = [PHOTOS_PART, ORDERS_PART]

export const V2_TABLES: readonly string[] = PARTS.flatMap((part) => part.tables)

export const SCHEMA_V2: Migration = { version: 2, name: 'photos, alteration orders, estimates', sql: PARTS.map((part) => part.sql).join('\n') }
