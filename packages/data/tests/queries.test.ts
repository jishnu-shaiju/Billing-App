import { describe, expect, it } from 'vitest'
import {
  adjustStock, countProducts, countStock, createCategory, createProduct, deleteCategory, deleteProduct, devicePrefixError, formatBillNumber, getProduct, getProductByCode,
  getSettings, inTransaction, listCategories, listProducts, listStockMovements, nextBillNumber, previewBillNumber, saveSettings, searchActivity, shopContext, stockOf,
  updateCategory, updateProduct, checkTotals, DEFAULT_SETTINGS, type Actor, type Ctx,
} from '../src/index'
import { freshDatabase } from './helpers'

const asha: Actor = { id: 'user-asha', name: 'Asha' }

async function shop(): Promise<Ctx> {
  let tick = Date.parse('2026-12-29T10:00:00.000Z')
  // Each reading of the clock is a millisecond later, so the order of rows is certain.
  return shopContext(await freshDatabase(), () => new Date(tick++))
}

async function withProducts() {
  const ctx = await shop()
  const grocery = await createCategory(ctx, asha, { name: 'Grocery', defaultGstRate: 5 })
  const veg = await createCategory(ctx, asha, { name: 'Vegetables' })
  const rice = await createProduct(ctx, asha, { name: 'Matta Rice 1kg', categoryId: grocery, sellingPrice: 62, mrp: 65, purchasePrice: 50, barcode: '8901234567890', itemCode: 'R100', openingStock: 20 })
  const tomato = await createProduct(ctx, asha, { name: 'Tomato', nameMl: 'തക്കാളി', categoryId: veg, sellingPrice: 40, unit: 'Kg', openingStock: 12.5, lowStock: 15 })
  const milk = await createProduct(ctx, asha, { name: 'MILK-ASSA-500', shortName: 'Milk', categoryId: grocery, sellingPrice: 29, mrp: 30 })
  return { ctx, grocery, veg, rice, tomato, milk }
}

describe('settings', () => {
  it('gives the defaults until something is saved', async () => {
    const ctx = await shop()
    expect(await getSettings(ctx)).toEqual(DEFAULT_SETTINGS)
  })

  it('saves only what changed and logs the old and new value', async () => {
    const ctx = await shop()
    const changes = await saveSettings(ctx, asha, { storeName: 'Asha Stores', roundOff: true, sizeAndColour: true })
    expect(changes).toEqual([{ key: 'storeName', from: '', to: 'Asha Stores' }, { key: 'sizeAndColour', from: false, to: true }])
    expect(await getSettings(ctx)).toMatchObject({ storeName: 'Asha Stores', sizeAndColour: true, paperWidth: 80 })
    await saveSettings(ctx, asha, { storeName: 'Asha Super Market' })
    expect((await ctx.db.all("SELECT id FROM settings WHERE key = 'storeName'"))).toHaveLength(1)
    const log = await searchActivity(ctx, { area: 'settings' })
    expect(log).toHaveLength(2)
    expect(log[0]).toMatchObject({ userName: 'Asha', important: true, details: { changes: [{ key: 'storeName', from: 'Asha Stores', to: 'Asha Super Market' }] } })
  })

  it('ignores a value of the wrong kind and saves nothing when nothing differs', async () => {
    const ctx = await shop()
    expect(await saveSettings(ctx, asha, { paperWidth: 'wide' as unknown as 80, roundOff: true })).toEqual([])
    expect(await searchActivity(ctx)).toEqual([])
  })
})

describe('categories', () => {
  it('adds, lists in till order then by name, and counts products', async () => {
    const { ctx, grocery } = await withProducts()
    await createCategory(ctx, asha, { name: 'Bakery', tillOrder: 1, defaultLowStock: 2.5 })
    const list = await listCategories(ctx)
    expect(list.map((c) => c.name)).toEqual(['Bakery', 'Grocery', 'Vegetables'])
    expect(list[0].defaultLowStock).toBe(2.5)
    expect(list.find((c) => c.id === grocery)).toMatchObject({ productCount: 2, defaultGstRate: 5 })
  })

  it('refuses an empty name and a name already used, whatever the capitals', async () => {
    const { ctx, veg } = await withProducts()
    await expect(createCategory(ctx, asha, { name: '  ' })).rejects.toThrow(/Type a name/)
    await expect(createCategory(ctx, asha, { name: 'grocery' })).rejects.toThrow(/already exists/)
    await expect(updateCategory(ctx, asha, veg, { name: 'GROCERY' })).rejects.toThrow(/already exists/)
    await updateCategory(ctx, asha, veg, { name: 'Vegetables', color: '#0a0' })
  })

  it('deletes a category with products only when told where to move them', async () => {
    const { ctx, grocery, veg, rice } = await withProducts()
    await expect(deleteCategory(ctx, asha, grocery)).rejects.toThrow(/2 products/)
    await deleteCategory(ctx, asha, grocery, veg)
    expect((await getProduct(ctx, rice))?.categoryId).toBe(veg)
    expect((await listCategories(ctx)).map((c) => c.name)).toEqual(['Vegetables'])
    // Marked deleted, not removed; and the name is free again.
    expect(await ctx.db.all('SELECT id FROM categories WHERE deleted_at IS NOT NULL')).toHaveLength(1)
    await createCategory(ctx, asha, { name: 'Grocery' })
  })
})

describe('products', () => {
  it('saves a product with its opening stock as a movement', async () => {
    const { ctx, rice, tomato } = await withProducts()
    expect(await getProduct(ctx, rice)).toMatchObject({ name: 'Matta Rice 1kg', sellingPrice: 62, mrp: 65, purchasePrice: 50, stock: 20, unit: 'Nos', categoryName: 'Grocery', active: true })
    expect(await getProduct(ctx, tomato)).toMatchObject({ stock: 12.5, unit: 'Kg', lowStock: 15 })
    expect(await listStockMovements(ctx, rice)).toMatchObject([{ kind: 'opening', quantity: 20, unitCost: 50, userId: 'user-asha' }])
    expect(await checkTotals(ctx.db)).toEqual([])
  })

  it('gives a product without a barcode a shop code with this phone letter', async () => {
    const { ctx, milk } = await withProducts()
    expect((await getProduct(ctx, milk))?.barcode).toMatch(/^BCA[2-9A-Z]{7}$/)
  })

  it('refuses a missing name, a selling price above MRP, an unknown category and a code already used', async () => {
    const { ctx, grocery } = await withProducts()
    await expect(createProduct(ctx, asha, { name: '', categoryId: grocery, sellingPrice: 1 })).rejects.toThrow(/name/)
    await expect(createProduct(ctx, asha, { name: 'Soap', categoryId: grocery, sellingPrice: 31, mrp: 30 })).rejects.toThrow(/above the MRP/)
    await expect(createProduct(ctx, asha, { name: 'Soap', categoryId: 'nope', sellingPrice: 10 })).rejects.toThrow(/category/)
    await expect(createProduct(ctx, asha, { name: 'Soap', categoryId: grocery, sellingPrice: 10, barcode: ' 8901234567890 ' })).rejects.toThrow(/already on "Matta Rice 1kg"/)
    await expect(createProduct(ctx, asha, { name: 'Soap', categoryId: grocery, sellingPrice: 10, itemCode: 'r100' })).rejects.toThrow(/already on/)
    expect(await countProducts(ctx)).toEqual({ all: 3, active: 3 })
  })

  it('keeps a barcode with a space inside exactly as scanned', async () => {
    const { ctx, grocery } = await withProducts()
    const id = await createProduct(ctx, asha, { name: 'Imported jam', categoryId: grocery, sellingPrice: 250, barcode: 'JAM 128' })
    expect((await getProductByCode(ctx, 'JAM 128'))?.id).toBe(id)
  })

  it('finds a product by a scan of its barcode or its item code', async () => {
    const { ctx, rice } = await withProducts()
    expect((await getProductByCode(ctx, '8901234567890'))?.id).toBe(rice)
    expect((await getProductByCode(ctx, 'r100'))?.id).toBe(rice)
    expect(await getProductByCode(ctx, '0000')).toBeNull()
    expect(await getProductByCode(ctx, '')).toBeNull()
  })

  it('changes a product, checks the price again and logs a price change as important', async () => {
    const { ctx, rice } = await withProducts()
    await expect(updateProduct(ctx, asha, rice, { sellingPrice: 70 })).rejects.toThrow(/above the MRP/)
    await updateProduct(ctx, asha, rice, { sellingPrice: 64, shelfLocation: 'A3' })
    expect(await getProduct(ctx, rice)).toMatchObject({ sellingPrice: 64, shelfLocation: 'A3', stock: 20 })
    expect((await searchActivity(ctx, { area: 'products:setPrice' }))[0]).toMatchObject({ important: true, details: { from: 62, to: 64 } })
  })

  it('keeps size, colour and style code for shops that use them', async () => {
    const { ctx, grocery } = await withProducts()
    const id = await createProduct(ctx, asha, { name: 'Kurti', categoryId: grocery, sellingPrice: 499, styleCode: 'K-12', size: 'M', colour: 'Red' })
    expect(await getProduct(ctx, id)).toMatchObject({ styleCode: 'K-12', size: 'M', colour: 'Red' })
  })

  it('searches by name, word order, code, Malayalam and Manglish, best match first', async () => {
    const { ctx, rice, tomato, milk } = await withProducts()
    const ids = async (search: string) => (await listProducts(ctx, { search })).map((p) => p.id)
    expect(await ids('rice')).toEqual([rice])
    expect(await ids('milk 500')).toEqual([milk])
    expect(await ids('R100')).toEqual([rice])
    expect(await ids('890123')).toEqual([rice])
    expect(await ids('തക്കാളി')).toEqual([tomato])
    expect(await ids('thakkali')).toEqual([tomato])
    expect(await ids('takali')).toEqual([tomato])
    expect(await ids('zzz')).toEqual([])
    expect(await ids('100%')).toEqual([])
    expect((await listProducts(ctx)).map((p) => p.name)).toEqual(['Matta Rice 1kg', 'MILK-ASSA-500', 'Tomato'])
  })

  it('lists by category, hides inactive products, and lists low stock lowest first', async () => {
    const { ctx, veg, rice, tomato, milk } = await withProducts()
    expect((await listProducts(ctx, { categoryId: veg })).map((p) => p.id)).toEqual([tomato])
    await updateProduct(ctx, asha, rice, { active: false })
    expect((await listProducts(ctx)).map((p) => p.id)).not.toContain(rice)
    expect((await listProducts(ctx, { includeInactive: true })).map((p) => p.id)).toContain(rice)
    // Tomato: 12.5 against its own level 15. Milk: 0 against the shop level 5.
    expect((await listProducts(ctx, { lowOnly: true, shopLowStock: 5 })).map((p) => p.id)).toEqual([milk, tomato])
  })

  it('pages through a list', async () => {
    const { ctx } = await withProducts()
    expect((await listProducts(ctx, { limit: 2 })).map((p) => p.name)).toEqual(['Matta Rice 1kg', 'MILK-ASSA-500'])
    expect((await listProducts(ctx, { limit: 2, offset: 2 })).map((p) => p.name)).toEqual(['Tomato'])
  })

  it('marks an unsold product deleted and frees its barcode', async () => {
    const { ctx, grocery, rice } = await withProducts()
    await deleteProduct(ctx, asha, rice)
    expect(await getProduct(ctx, rice)).toBeNull()
    expect(await ctx.db.all('SELECT id FROM products WHERE id = ? AND deleted_at IS NOT NULL', [rice])).toHaveLength(1)
    await createProduct(ctx, asha, { name: 'New rice', categoryId: grocery, sellingPrice: 60, barcode: '8901234567890' })
    await expect(deleteProduct(ctx, asha, rice)).rejects.toThrow(/no longer exists/)
  })
})

describe('stock', () => {
  it('adds and removes stock with a reason and says what is left', async () => {
    const { ctx, rice } = await withProducts()
    expect(await adjustStock(ctx, asha, rice, -2, 'Damaged', 'torn bag')).toBe(18)
    expect(await adjustStock(ctx, asha, rice, 0.5, 'Found')).toBe(18.5)
    expect(await stockOf(ctx, rice)).toBe(18.5)
    await expect(adjustStock(ctx, asha, rice, -1, ' ')).rejects.toThrow(/reason/)
    await expect(adjustStock(ctx, asha, rice, 0, 'Damaged')).rejects.toThrow(/zero/)
    expect((await listStockMovements(ctx, rice)).map((m) => [m.kind, m.quantity, m.reason])).toEqual([['adjust', 0.5, 'Found'], ['adjust', -2, 'Damaged'], ['opening', 20, null]])
    expect((await searchActivity(ctx, { area: 'stock:adjust' }))[1]).toMatchObject({ details: { before: 20, after: 18, reason: 'Damaged' } })
  })

  it('turns a shelf count into one movement for the difference', async () => {
    const { ctx, rice } = await withProducts()
    expect(await countStock(ctx, asha, rice, 17, 20)).toBe(17)
    expect(await stockOf(ctx, rice)).toBe(17)
    expect((await listStockMovements(ctx, rice))[0]).toMatchObject({ kind: 'count', quantity: -3, reason: 'Short in a count' })
    await countStock(ctx, asha, rice, 17, 17)
    expect(await listStockMovements(ctx, rice)).toHaveLength(2)
  })

  it('refuses a count when the stock changed after it was counted', async () => {
    const { ctx, rice } = await withProducts()
    await adjustStock(ctx, asha, rice, -1, 'Damaged')
    await expect(countStock(ctx, asha, rice, 20, 20)).rejects.toThrow(/Count it again/)
    expect(await stockOf(ctx, rice)).toBe(19)
  })
})

describe('bill numbers', () => {
  it('formats with the phone letter inside 16 characters', () => {
    expect(formatBillNumber('INV', 'A', '2627', 1)).toBe('INV-A-2627-00001')
    expect(formatBillNumber('INV', 'A', '2627', 1)).toHaveLength(16)
    expect(formatBillNumber('toolong', 'B', '2627', 42)).toBe('INV-B-2627-00042')
    expect(devicePrefixError('SM')).toBeNull()
    expect(devicePrefixError('ABCD')).toMatch(/at most 3/)
    expect(devicePrefixError('a-b')).toMatch(/letters and digits/)
  })

  it('counts up per series and starts again on 1 April', async () => {
    const ctx = await shop()
    const march = new Date(2027, 2, 31)
    const april = new Date(2027, 3, 1)
    expect(await previewBillNumber(ctx, 'invoice', 'INV', march)).toBe('INV-A-2627-00001')
    expect(await nextBillNumber(ctx, 'invoice', 'INV', march)).toBe('INV-A-2627-00001')
    expect(await nextBillNumber(ctx, 'invoice', 'INV', march)).toBe('INV-A-2627-00002')
    expect(await nextBillNumber(ctx, 'credit_note', 'CN', march)).toBe('CN-A-2627-00001')
    expect(await nextBillNumber(ctx, 'invoice', 'INV', april)).toBe('INV-A-2728-00001')
    expect(await previewBillNumber(ctx, 'invoice', 'INV', march)).toBe('INV-A-2627-00003')
  })

  it('uses no number when the bill it was for is not saved', async () => {
    const ctx = await shop()
    await expect(inTransaction(ctx, async (tx) => {
      await nextBillNumber(tx, 'invoice', 'INV')
      throw new Error('the bill failed')
    })).rejects.toThrow('the bill failed')
    expect(await nextBillNumber(ctx, 'invoice', 'INV')).toMatch(/-00001$/)
  })
})

describe('activity log', () => {
  it('filters by person, kind, importance and words, newest first', async () => {
    const { ctx, rice } = await withProducts()
    await adjustStock(ctx, { id: 'user-binu', name: 'Binu' }, rice, -1, 'Damaged')
    expect((await searchActivity(ctx, { userId: 'user-binu' })).map((e) => e.action)).toEqual(['stock:adjust'])
    expect((await searchActivity(ctx, { importantOnly: true })).map((e) => e.action)).toEqual(['stock:adjust'])
    expect((await searchActivity(ctx, { search: 'tomato' })).map((e) => e.action)).toEqual(['products:create'])
    expect((await searchActivity(ctx, { area: 'categories' }))).toHaveLength(2)
    const all = await searchActivity(ctx)
    expect(all[0].action).toBe('stock:adjust')
    expect(await searchActivity(ctx, { limit: 2, offset: 1 })).toEqual(all.slice(1, 3))
  })
})
