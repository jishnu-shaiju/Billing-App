import { openDatabase, shopContext, Users, type Ctx } from '@shop/data'
import { openShopDatabase } from './shopSqlite'

/* Everything the screens need, made once when the app starts. Screens never open the database themselves. */
export interface Shop {
  ctx: Ctx
  users: Users
  sqliteVersion: string
}

export async function openShop(): Promise<Shop> {
  const { db, sqliteVersion } = await openShopDatabase('shop.db')
  const ctx = shopContext(await openDatabase(db))
  return { ctx, users: new Users(ctx), sqliteVersion }
}
