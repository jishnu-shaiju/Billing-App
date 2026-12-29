import type { Migration } from '../migrate'
import { SCHEMA_V1 } from './v1'

export { BASE_TABLES, LOCAL_TABLES, REBUILD_TOTALS, SHOP_TABLES } from './v1'

/** Every schema version, oldest first. */
export const MIGRATIONS: readonly Migration[] = [SCHEMA_V1]
