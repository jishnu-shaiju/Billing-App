import Database from 'better-sqlite3'
import { expect, it } from 'vitest'
import { betterSqliteDriver } from '../src/drivers/betterSqlite'
import { importVyapar } from '../src/import/vyapar'
import { checkTotals, openDatabase, shopContext } from '../src/index'

/*
 * A trial import of a real Vyapar file into a throw-away database, to read
 * the report before doing it on the phone:
 *   VYAPAR_FILE=/path/to/SHOP.vyp npm run speed -- vyapar-file
 * (.vyp is the file inside the .vyb zip.) Nothing is written anywhere.
 */
const file = process.env.VYAPAR_FILE

it.skipIf(!file)('trial import of a Vyapar file', async () => {
  const source = new Database(file as string, { readonly: true, fileMustExist: true })
  const ctx = shopContext(await openDatabase(betterSqliteDriver(new Database(':memory:'))))
  const report = await importVyapar(ctx, { id: null, name: 'Trial import' }, betterSqliteDriver(source))
  console.log(JSON.stringify(report, null, 2))

  // The new shop must add up to the same stock and the same money owed as Vyapar.
  const theirs = source.prepare('SELECT (SELECT ROUND(SUM(item_stock_quantity), 3) FROM kb_items WHERE item_type = 1) AS stock, (SELECT ROUND(SUM(amount), 2) FROM kb_names WHERE name_type = 1) AS owed').get() as { stock: number; owed: number }
  const ours = await ctx.db.get<{ stock: number; owed: number }>('SELECT (SELECT SUM(total) FROM stock_levels) / 1000.0 AS stock, (SELECT SUM(total) FROM customer_balances) / 100.0 AS owed')
  console.log('stock units: Vyapar', theirs.stock, 'new', ours?.stock, '| owed: Vyapar', theirs.owed, 'new', ours?.owed)
  expect(ours?.stock).toBe(theirs.stock)
  expect(ours?.owed).toBe(theirs.owed)
  expect(await checkTotals(ctx.db)).toEqual([])
})
