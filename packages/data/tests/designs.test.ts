import { describe, expect, it } from 'vitest'
import {
  addVariants, createCategory, createProduct, getDesign, getProduct, listDesigns, listProducts, listStockMovements, searchActivity, setPhoto, shopContext, softDelete, sortSizes, stockOf,
  type Actor, type Ctx,
} from '../src/index'
import { freshDatabase } from './helpers'

async function shop() {
  let clock = Date.parse('2026-12-29T10:00:00.000Z')
  const ctx: Ctx = shopContext(await freshDatabase(), () => new Date(clock++))
  const admin: Actor = { id: null, name: 'Sneha' }
  const dresses = await createCategory(ctx, admin, { name: 'Dresses' })
  const base = { categoryId: dresses, sellingPrice: 450, mrp: 499, purchasePrice: 300, gstRate: 5, styleCode: 'K-12' }
  const blueM = await createProduct(ctx, admin, { ...base, name: 'Kurti Blue M', size: 'M', colour: 'Blue', openingStock: 4, barcode: 'K1' })
  const blueL = await createProduct(ctx, admin, { ...base, name: 'Kurti Blue L', size: 'L', colour: 'Blue', openingStock: 2, barcode: 'K2', sellingPrice: 470 })
  const redM = await createProduct(ctx, admin, { ...base, name: 'Kurti Red M', size: 'M', colour: 'Red', barcode: 'K3', styleCode: ' k-12 ' })
  const saree = await createProduct(ctx, admin, { name: 'Cotton Saree', categoryId: dresses, sellingPrice: 1200, openingStock: 3, barcode: 'S1' })
  const input = { styleCode: 'K-12', name: 'Kurti', categoryId: dresses, sellingPrice: 450, mrp: 499, purchasePrice: 300, gstRate: 5, unit: 'Nos' }
  return { ctx, admin, dresses, blueM, blueL, redM, saree, input }
}

describe('sizes in order', () => {
  it('puts letter sizes small to big, then numbers, then other words, Free last', () => {
    expect(sortSizes(['Free', 'XL', '32', 'S', 'Kids', '3XL', 'xs', 'M', '28', 'XXL', 'L', '2XL', '', '30'])).toEqual(['xs', 'S', 'M', 'L', 'XL', '2XL', 'XXL', '3XL', '28', '30', '32', 'Kids', 'Free', ''])
  })
})

describe('designs', () => {
  it('groups products by style code, whatever the letters’ case, and leaves out products without one', async () => {
    const s = await shop()
    const designs = await listDesigns(s.ctx)
    expect(designs).toEqual([{ styleCode: 'K-12', name: 'Kurti', categoryName: 'Dresses', variants: 3, stock: 6, priceFrom: 450, priceTo: 470, photoProductId: null }])
  })

  it('lends the design the photo of one of its products', async () => {
    const s = await shop()
    await setPhoto(s.ctx, s.admin, 'product', s.blueL, { mime: 'image/jpeg', data: 'AAAA' })
    expect((await listDesigns(s.ctx))[0].photoProductId).toBe(s.blueL)
    expect((await getDesign(s.ctx, 'k-12'))?.photoProductId).toBe(s.blueL)
  })

  it('finds a design by its code, by the name of one of its products or by a barcode', async () => {
    const s = await shop()
    await addVariants(s.ctx, s.admin, { ...s.input, styleCode: '', name: 'Anarkali Gown', cells: [{ size: 'Free', colour: 'Green' }] })
    expect((await listDesigns(s.ctx)).map((d) => d.name)).toEqual(['Anarkali Gown', 'Kurti'])
    expect((await listDesigns(s.ctx, { search: 'k-1' })).map((d) => d.styleCode)).toEqual(['K-12'])
    expect((await listDesigns(s.ctx, { search: 'red' })).map((d) => [d.styleCode, d.variants])).toEqual([['K-12', 3]])
    expect((await listDesigns(s.ctx, { search: 'K2' })).map((d) => d.styleCode)).toEqual(['K-12'])
    expect(await listDesigns(s.ctx, { search: 'saree' })).toEqual([])
    expect(await listDesigns(s.ctx, { limit: 1 })).toHaveLength(1)
  })

  it('does not count a removed product', async () => {
    const s = await shop()
    await softDelete(s.ctx, 'products', s.blueL)
    expect((await listDesigns(s.ctx))[0]).toMatchObject({ variants: 2, stock: 4, priceTo: 450 })
  })

  it('shows one design: every size and colour, sizes and colours in order', async () => {
    const s = await shop()
    await addVariants(s.ctx, s.admin, { ...s.input, cells: [{ size: 'S', colour: 'Blue', openingStock: 1 }, { size: 'Free', colour: 'Blue' }, { size: '32', colour: 'Blue' }] })
    const design = await getDesign(s.ctx, 'K-12')
    expect(design).toMatchObject({ styleCode: 'K-12', name: 'Kurti', variants: 6, stock: 7, categoryId: s.dresses, sellingPrice: 450, mrp: 499, purchasePrice: 300, gstRate: 5, unit: 'Nos' })
    expect(design?.sizes).toEqual(['S', 'M', 'L', '32', 'Free'])
    expect(design?.colours).toEqual(['Blue', 'Red'])
    expect(design?.list.find((v) => v.id === s.blueM)).toEqual({ id: s.blueM, name: 'Kurti Blue M', size: 'M', colour: 'Blue', barcode: 'K1', sellingPrice: 450, stock: 4, lowStock: 0, trackStock: true, active: true })
    expect(await getDesign(s.ctx, 'NOPE')).toBeNull()
    expect(await getDesign(s.ctx, '')).toBeNull()
  })

  it('names a design by what its products’ names share', async () => {
    const s = await shop()
    await createProduct(s.ctx, s.admin, { name: 'Silk Saree Gold', categoryId: s.dresses, sellingPrice: 900, styleCode: 'SS', colour: 'Gold' })
    await createProduct(s.ctx, s.admin, { name: 'Silk Saree Green', categoryId: s.dresses, sellingPrice: 900, styleCode: 'SS', colour: 'Green' })
    await createProduct(s.ctx, s.admin, { name: 'Frock', categoryId: s.dresses, sellingPrice: 300, styleCode: 'F1', size: '24' })
    await createProduct(s.ctx, s.admin, { name: 'Baby dress', categoryId: s.dresses, sellingPrice: 300, styleCode: 'F1', size: '26' })
    expect((await listDesigns(s.ctx)).map((d) => [d.styleCode, d.name])).toEqual([['F1', 'Frock'], ['K-12', 'Kurti'], ['SS', 'Silk Saree']])
  })
})

describe('adding sizes and colours', () => {
  it('makes one product for each, with its own code and its opening stock as a stock movement', async () => {
    const s = await shop()
    const added = await addVariants(s.ctx, s.admin, { ...s.input, hsn: '6204', lowStock: 2, cells: [{ size: 'XL', colour: 'Red', openingStock: 5 }, { size: 'XL', colour: 'Blue', openingStock: 0 }] })
    expect(added.styleCode).toBe('K-12')
    expect(added.skipped).toEqual([])
    expect(added.created.map((c) => [c.name, c.size, c.colour])).toEqual([['Kurti Red XL', 'XL', 'Red'], ['Kurti Blue XL', 'XL', 'Blue']])
    const redXl = await getProduct(s.ctx, added.created[0].id)
    expect(redXl).toMatchObject({ name: 'Kurti Red XL', styleCode: 'K-12', size: 'XL', colour: 'Red', sellingPrice: 450, mrp: 499, purchasePrice: 300, gstRate: 5, hsn: '6204', unit: 'Nos', lowStock: 2, stock: 5, categoryId: s.dresses, trackStock: true })
    expect(redXl?.barcode).toMatch(/^BC/)
    expect(redXl?.barcode).not.toBe((await getProduct(s.ctx, added.created[1].id))?.barcode)
    expect((await listStockMovements(s.ctx, added.created[0].id)).map((m) => [m.kind, m.quantity])).toEqual([['opening', 5]])
    expect(await listStockMovements(s.ctx, added.created[1].id)).toEqual([])
    expect((await searchActivity(s.ctx, {})).some((a) => a.action === 'designs:addVariants')).toBe(true)
  })

  it('skips a size and colour the design already has, whatever the case, and says so', async () => {
    const s = await shop()
    const added = await addVariants(s.ctx, s.admin, { ...s.input, cells: [{ size: 'm', colour: 'BLUE', openingStock: 9 }, { size: 'S', colour: 'Blue', openingStock: 1 }, { size: 's', colour: 'blue', openingStock: 7 }] })
    expect(added.skipped).toEqual([{ size: 'm', colour: 'BLUE' }])
    expect(added.created.map((c) => c.name)).toEqual(['Kurti Blue S'])
    expect(await stockOf(s.ctx, s.blueM)).toBe(4)
    expect((await getDesign(s.ctx, 'K-12'))?.variants).toBe(4)
  })

  it('refuses when there is nothing new to add', async () => {
    const s = await shop()
    await expect(addVariants(s.ctx, s.admin, { ...s.input, cells: [{ size: 'M', colour: 'Blue' }] })).rejects.toThrow('The design already has every one of these sizes and colours.')
    await expect(addVariants(s.ctx, s.admin, { ...s.input, cells: [] })).rejects.toThrow('Choose at least one size or colour.')
    await expect(addVariants(s.ctx, s.admin, { ...s.input, name: ' ', cells: [{ size: 'S' }] })).rejects.toThrow('Type the name of the design.')
  })

  it('adds all of them or none', async () => {
    const s = await shop()
    const before = (await listProducts(s.ctx, { limit: 200 })).length
    // The second one is refused (stock below zero): the first must not stay.
    await expect(addVariants(s.ctx, s.admin, { ...s.input, cells: [{ size: 'S', colour: 'Red', openingStock: 3 }, { size: 'L', colour: 'Red', openingStock: -1 }] })).rejects.toThrow('The stock of Red L cannot be below zero.')
    // The usual product rules still hold: a price above the MRP is refused.
    await expect(addVariants(s.ctx, s.admin, { ...s.input, sellingPrice: 600, cells: [{ size: 'S', colour: 'Red' }] })).rejects.toThrow('The selling price cannot be above the MRP.')
    await expect(addVariants(s.ctx, s.admin, { ...s.input, categoryId: 'none', cells: [{ size: 'S', colour: 'Red' }] })).rejects.toThrow('Choose a category.')
    expect((await listProducts(s.ctx, { limit: 200 })).length).toBe(before)
    expect((await getDesign(s.ctx, 'K-12'))?.variants).toBe(3)
    const moves = await s.ctx.db.all<{ n: number }>("SELECT COUNT(*) AS n FROM stock_movements WHERE kind = 'opening'")
    expect(moves[0].n).toBe(3)
  })

  it('starts a design: makes a style code from the name, and never one that is in use', async () => {
    const s = await shop()
    const first = await addVariants(s.ctx, s.admin, { ...s.input, styleCode: '', name: 'Anarkali Kurti', newDesign: true, cells: [{ size: 'M', colour: 'Pink', openingStock: 2 }, { size: 'L', colour: 'Pink' }] })
    expect(first.styleCode).toBe('ANARKALI-KURTI')
    const second = await addVariants(s.ctx, s.admin, { ...s.input, styleCode: null, name: 'Anarkali Kurti', newDesign: true, cells: [{ size: 'M' }] })
    expect(second.styleCode).toBe('ANARKALI-KURTI-2')
    expect(second.created[0].name).toBe('Anarkali Kurti M')
    const typed = await addVariants(s.ctx, s.admin, { ...s.input, styleCode: ' ch-7 ', name: 'Churidar', newDesign: true, cells: [{ colour: 'Black' }] })
    expect(typed.styleCode).toBe('CH-7')
    expect((await getDesign(s.ctx, 'ch-7'))?.list.map((v) => [v.name, v.size, v.colour])).toEqual([['Churidar Black', '', 'Black']])
    const malayalam = await addVariants(s.ctx, s.admin, { ...s.input, styleCode: '', name: 'ചുരിദാർ', newDesign: true, cells: [{ size: 'M' }] })
    expect(malayalam.styleCode).toBe('DESIGN')
    await expect(addVariants(s.ctx, s.admin, { ...s.input, newDesign: true, cells: [{ size: 'XL', colour: 'Red' }] })).rejects.toThrow('The style code K-12 is already on "Kurti". Type another, or leave it empty.')
  })
})
