import type { Migration } from '../migrate'
import { SCHEMA_V1, SHOP_TABLES as V1_TABLES } from './v1'
import { SCHEMA_V2, V2_TABLES } from './v2'

export { BASE_TABLES, LOCAL_TABLES, REBUILD_TOTALS } from './v1'

/** Tables that hold shop records and will be synced in phase two. */
export const SHOP_TABLES: readonly string[] = [...V1_TABLES, ...V2_TABLES]

/** Every schema version, oldest first. */
export const MIGRATIONS: readonly Migration[] = [SCHEMA_V1, SCHEMA_V2]
