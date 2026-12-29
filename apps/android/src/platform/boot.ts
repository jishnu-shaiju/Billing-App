import { openDatabase, shopContext, Users, type Ctx } from '@shop/data'
import type { Platform } from './types'

/* Everything the screens need, made once when the app starts. Screens never open the database themselves. */
export interface Shop {
  ctx: Ctx
  users: Users
  sqliteVersion: string
  platform: Platform
  /** The database file in use. */
  databaseName: string
}

const NAME_KEY = 'shop.database'
export const DEFAULT_DATABASE = 'shop.db'

/** Which database file is the shop. A restore writes a new file and then points here, so a restore that fails changes nothing. */
export function databaseName(): string {
  try {
    const saved = localStorage.getItem(NAME_KEY)
    return saved && /^[A-Za-z0-9_.-]+$/.test(saved) ? saved : DEFAULT_DATABASE
  } catch {
    return DEFAULT_DATABASE
  }
}

export function useDatabase(name: string): void {
  localStorage.setItem(NAME_KEY, name)
}

export async function openShop(platform: Platform, name: string = databaseName()): Promise<Shop> {
  const { db, sqliteVersion } = await platform.openDatabase(name)
  const ctx = shopContext(await openDatabase(db))
  return { ctx, users: new Users(ctx), sqliteVersion, platform, databaseName: name }
}
