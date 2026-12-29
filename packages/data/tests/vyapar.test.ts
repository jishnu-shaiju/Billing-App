import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { betterSqliteDriver } from '../src/drivers/betterSqlite'
import { importVyapar } from '../src/import/vyapar'
import { checkTotals, createCategory, getProductByCode, getSettings, listCategories, listProducts, searchActivity, shopContext, type Actor, type SqlDriver } from '../src/index'
import { freshDatabase } from './helpers'

const owner: Actor = { id: 'u1', name: 'Owner' }

/** A small made-up file with the Vyapar tables and columns the importer reads. No real shop data. */
function vyaparFile(): SqlDriver {
  const db = new Database(':memory:')
  db.exec(`
    PRAGMA user_version = 112;
    CREATE TABLE kb_firms (firm_id INTEGER PRIMARY KEY, firm_name TEXT, firm_phone TEXT, firm_address TEXT, firm_gstin_number TEXT);
    CREATE TABLE kb_tax_code (tax_code_id INTEGER PRIMARY KEY, tax_rate REAL);
    CREATE TABLE kb_item_units (unit_id INTEGER PRIMARY KEY, unit_short_name TEXT);
    CREATE TABLE kb_item_categories (item_category_id INTEGER PRIMARY KEY, item_category_name TEXT);
    CREATE TABLE kb_item_categories_mapping (id INTEGER PRIMARY KEY, item_id INTEGER, category_id INTEGER);
    CREATE TABLE kb_item_images (item_image_id INTEGER PRIMARY KEY, item_id INTEGER);
    CREATE TABLE kb_items (item_id INTEGER PRIMARY KEY, item_name TEXT, item_sale_unit_price REAL, item_purchase_unit_price REAL, item_stock_quantity REAL, item_min_stock_quantity REAL,
      item_location TEXT, item_code TEXT, item_hsn_sac_code TEXT, item_description TEXT, item_is_active INTEGER DEFAULT 1, item_mrp REAL, item_tax_type INTEGER DEFAULT 2, item_tax_id INTEGER,
      item_type INTEGER DEFAULT 1, base_unit_id INTEGER);
    CREATE TABLE kb_names (name_id INTEGER PRIMARY KEY, full_name TEXT, phone_number TEXT, email TEXT, amount REAL, address TEXT, name_gstin_number TEXT, name_state TEXT, pincode TEXT,
      credit_limit REAL, credit_limit_enabled INTEGER, name_is_active INTEGER DEFAULT 1, name_type INTEGER DEFAULT 1);
    CREATE TABLE kb_transactions (txn_id INTEGER PRIMARY KEY, txn_type INTEGER);

    INSERT INTO kb_firms VALUES (1, 'Test Dresses', '9800000001', '', ''), (2, 'Second firm', '', '', '');
    INSERT INTO kb_tax_code VALUES (1, 0), (2, 5);
    INSERT INTO kb_item_units VALUES (1, 'Pcs');
    INSERT INTO kb_item_categories VALUES (1, 'Churidar'), (2, 'Saree');
    INSERT INTO kb_item_categories_mapping VALUES (1, 1, 1), (2, 2, 2), (3, 2, 1);
    INSERT INTO kb_item_images VALUES (1, 1);
    INSERT INTO kb_items (item_id, item_name, item_sale_unit_price, item_purchase_unit_price, item_stock_quantity, item_min_stock_quantity, item_location, item_code, item_tax_id, base_unit_id, item_mrp) VALUES
      (1, 'Cotton churidar', 850, 600, 4, 2, 'Rack 1', 'CH1001', 1, 1, 900),
      (2, 'Silk saree', 2000, 1500, 0, 0, '', '8901234567890', 2, NULL, NULL),
      (3, 'Cotton churidar', 900, 650, -1, 0, NULL, 'CH1001', NULL, NULL, 800),
      (4, 'Shawl', 300, 200, 6, 0, NULL, NULL, NULL, NULL, NULL);
    INSERT INTO kb_items (item_id, item_name, item_type) VALUES (5, 'Electricity', 2);
    INSERT INTO kb_names (name_id, full_name, phone_number, amount, credit_limit, credit_limit_enabled, name_type) VALUES
      (1, 'Anu', '9800000002', 1250.5, 5000, 1, 1), (2, 'Bindu', NULL, 0, 0, 0, 1), (3, 'Thread supplier', NULL, -300, 0, 0, 1), (4, 'Rent', NULL, 0, 0, 0, 2);
    INSERT INTO kb_transactions VALUES (1, 1), (2, 1), (3, 7), (4, 65);
  `)
  return betterSqliteDriver(db)
}

describe('import from Vyapar', () => {
  it('brings over the shop, categories, products with stock, and parties with what they owe', async () => {
    const ctx = shopContext(await freshDatabase())
    const report = await importVyapar(ctx, owner, vyaparFile())

    expect(report).toMatchObject({ sourceVersion: 112, shopName: 'Test Dresses', categories: 3, products: 4, productsWithStock: 3, stockUnits: 9, customers: 3, customersWhoOwe: 1, totalOwed: 1250.5 })
    expect(await getSettings(ctx)).toMatchObject({ storeName: 'Test Dresses', phone: '9800000001' })
    expect((await listCategories(ctx)).map((c) => [c.name, c.productCount])).toEqual([['Churidar', 1], ['General', 2], ['Saree', 1]])

    expect(await getProductByCode(ctx, 'CH1001')).toMatchObject({ name: 'Cotton churidar', sellingPrice: 850, purchasePrice: 600, mrp: 900, stock: 4, lowStock: 2, shelfLocation: 'Rack 1', unit: 'Pcs', categoryName: 'Churidar' })
    // 5% tax was outside the price in Vyapar; the selling price here includes it.
    expect(await getProductByCode(ctx, '8901234567890')).toMatchObject({ sellingPrice: 2100, gstRate: 5, stock: 0, unit: 'Nos', categoryName: 'Saree' })
    const all = await listProducts(ctx, { limit: 10 })
    const twin = all.find((p) => p.name === 'Cotton churidar (2)')
    expect(twin).toMatchObject({ stock: -1, mrp: null })
    expect(twin?.barcode).toMatch(/^BCA/)
    expect(all.find((p) => p.name === 'Shawl')?.barcode).toMatch(/^BCA/)

    const balances = await ctx.db.all<{ name: string; total: number }>('SELECT c.name, b.total FROM customers c LEFT JOIN customer_balances b ON b.customer_id = c.id ORDER BY c.name')
    expect(balances).toEqual([{ name: 'Anu', total: 125_050 }, { name: 'Bindu', total: null }, { name: 'Thread supplier', total: -30_000 }])
    expect((await ctx.db.get<{ credit_limit_paise: number }>("SELECT credit_limit_paise FROM customers WHERE name = 'Anu'"))?.credit_limit_paise).toBe(500_000)
    expect(await checkTotals(ctx.db)).toEqual([])
  })

  it('says what it changed and what it left behind', async () => {
    const ctx = shopContext(await freshDatabase())
    const report = await importVyapar(ctx, owner, vyaparFile())
    const changed = report.changed.join('\n')
    expect(changed).toMatch(/1 products had no item code/)
    expect(changed).toMatch(/1 products had an item code already used/)
    expect(changed).toMatch(/1 products had the same name/)
    expect(changed).toMatch(/2 products had no category/)
    expect(changed).toMatch(/1 products had a price without tax/)
    expect(changed).toMatch(/1 products had a selling price above their MRP/)
    expect(changed).toMatch(/1 products had stock below zero/)
    expect(changed).toMatch(/1 parties had a balance in their favour/)
    expect(changed).toMatch(/1 products were in more than one category/)
    const left = report.notCarried.join('\n')
    expect(left).toMatch(/2 past sales/)
    expect(left).toMatch(/1 expenses/)
    expect(left).toMatch(/1 transactions of Vyapar kind 65/)
    expect(left).toMatch(/1 items that are not products/)
    expect(left).toMatch(/1 expense categories/)
    expect(left).toMatch(/1 product photos/)
    expect(left).toMatch(/1 more firm/)
    expect((await searchActivity(ctx, { area: 'import' }))[0]).toMatchObject({ important: true, userName: 'Owner' })
  })

  it('refuses a shop that already has data, and a file that is not from Vyapar', async () => {
    const ctx = shopContext(await freshDatabase())
    await importVyapar(ctx, owner, vyaparFile())
    await expect(importVyapar(ctx, owner, vyaparFile())).rejects.toThrow(/empty shop/)
    const other = shopContext(await freshDatabase())
    await expect(importVyapar(other, owner, betterSqliteDriver(new Database(':memory:')))).rejects.toThrow(/not a Vyapar backup/)
  })

  it('leaves nothing behind when it fails half way', async () => {
    const ctx = shopContext(await freshDatabase())
    const source = vyaparFile()
    await source.exec('DROP TABLE kb_tax_code')
    await expect(importVyapar(ctx, owner, source)).rejects.toThrow()
    expect(await listCategories(ctx)).toEqual([])
    expect((await getSettings(ctx)).storeName).toBe('')
    await createCategory(ctx, owner, { name: 'Still works' })
  })
})
