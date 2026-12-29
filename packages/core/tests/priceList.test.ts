import { describe, expect, it } from 'vitest'
import { priceListCount, priceListGroups, priceListText } from '../src/priceList'

const categories = [{ id: 2, name: 'Dairy' }, { id: 1, name: 'Produce' }]
const products = [
  { id: 1, name: 'Tomato', unit: 'Kg', sellingPrice: 38, mrp: null, stockQty: 18, active: 1, categoryId: 1 },
  { id: 2, name: 'Milk 500ml', name_ml: 'പാൽ', unit: 'Nos', sellingPrice: 29, mrp: 30, stockQty: 0, active: 1, categoryId: 2 },
  { id: 3, name: 'Curd', unit: 'Nos', sellingPrice: 40, mrp: 40, stockQty: 5, active: 1, categoryId: 2 },
  { id: 4, name: 'Old stock', unit: 'Nos', sellingPrice: 12, stockQty: 3, active: 0, categoryId: 1 },
  { id: 5, name: 'Free bag', unit: 'Nos', sellingPrice: 0, stockQty: 3, active: 1, categoryId: 1 },
  { id: 6, name: 'Loose rice', unit: 'Kg', sellingPrice: 52.5, stockQty: 0, active: 1, categoryId: null, track_stock: 0 },
]

describe('price list', () => {
  it('groups active priced products by category order', () => {
    const groups = priceListGroups(products, categories, { categoryIds: [], inStockOnly: false, showMrp: true })
    expect(groups.map((group) => group.category)).toEqual(['Dairy', 'Produce', 'Other'])
    expect(groups[0].items.map((item) => item.name)).toEqual(['Curd', 'Milk 500ml'])
    expect(groups[0].items[1].mrp).toBe(30)
    expect(groups[0].items[0].mrp).toBeNull()
    expect(priceListCount(groups)).toBe(4)
  })
  it('filters by category and stock (untracked items stay)', () => {
    const groups = priceListGroups(products, categories, { categoryIds: [2], inStockOnly: true, showMrp: false })
    expect(groups).toEqual([{ category: 'Dairy', items: [{ name: 'Curd', name_ml: null, unit: 'Nos', price: 40, mrp: null }] }])
    expect(priceListCount(priceListGroups(products, categories, { categoryIds: [], inStockOnly: true, showMrp: false }))).toBe(3)
  })
  it('writes WhatsApp text', () => {
    const text = priceListText(priceListGroups(products, categories, { categoryIds: [], inStockOnly: false, showMrp: true }), { name: 'Asha Stores', phone: '9876543210' }, '06/12/2026')
    expect(text).toContain('*Asha Stores — Price list*')
    expect(text).toContain('*Dairy*')
    expect(text).toContain('• Milk 500ml — ₹29/Nos (MRP ₹30)')
    expect(text).toContain('• Loose rice — ₹52.50/Kg')
  })
})

describe('printable price list', async () => {
  const { cleanPriceListGroups, priceListHtml } = await import('../src/priceListHtml')
  it('checks and escapes what the renderer sends', () => {
    const groups = cleanPriceListGroups([{ category: '<b>Dairy</b>', items: [{ name: 'Milk <x>', unit: 'Nos', price: 29, mrp: 30 }, { name: '', price: 5 }, { name: 'Bad', price: -1 }] }])
    expect(groups[0].items).toHaveLength(1)
    const html = priceListHtml(groups, { name: 'Asha & Co' }, '06/12/2026')
    expect(html).toContain('&lt;b&gt;Dairy&lt;/b&gt;')
    expect(html).toContain('Milk &lt;x&gt;')
    expect(html).toContain('Asha &amp; Co')
    expect(html).toContain('<s>₹30.00</s>')
    expect(() => cleanPriceListGroups([])).toThrow(/nothing/)
    expect(() => cleanPriceListGroups('x')).toThrow()
  })
})
