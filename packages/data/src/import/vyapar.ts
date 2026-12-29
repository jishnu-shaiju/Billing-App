import { logActivity } from '../activity'
import { inTransaction, insertRow, text, type Actor, type Ctx } from '../context'
import type { SqlDriver } from '../driver'
import { cleanBarcode, searchKeyFor, shopBarcode } from '../products'
import { saveSettings } from '../settings'
import { addStockMovement } from '../stock'
import { toMilli, toPaise } from '../units'

/*
 * Brings a shop's Vyapar data into an empty shop.
 *
 * A Vyapar backup (.vyb) is a zip that holds one SQLite file (.vyp). The
 * caller unzips it and opens that file read-only as `source`.
 *
 * Carried over: the shop's name and phone, item categories, products with
 * their code, prices, low-stock level, shelf and the stock on hand (as one
 * opening movement each), and parties with what they owe (as one opening
 * ledger row each).
 *
 * Not carried over, and listed in the report: past sales, expenses, other
 * transaction kinds, item photos, expense items and expense categories.
 *
 * Written against Vyapar's database format 112 (December 2026).
 */

export interface VyaparReport {
  sourceVersion: number
  shopName: string | null
  categories: number
  products: number
  productsWithStock: number
  stockUnits: number
  customers: number
  customersWhoOwe: number
  totalOwed: number
  /** Things that were changed on the way in, one line each. */
  changed: string[]
  /** Things that could not be carried over, one line each. */
  notCarried: string[]
}

interface Item {
  item_id: number; item_name: string | null; item_sale_unit_price: number | null; item_purchase_unit_price: number | null; item_stock_quantity: number | null
  item_min_stock_quantity: number | null; item_location: string | null; item_code: string | null; item_hsn_sac_code: string | null; item_description: string | null
  item_is_active: number | null; item_mrp: number | null; item_tax_type: number | null; tax_rate: number | null; unit: string | null; category: string | null
}

const VYAPAR_SALE = 1
const VYAPAR_EXPENSE = 7
const VYAPAR_PRODUCT = 1
const VYAPAR_PARTY = 1
const TAX_EXCLUSIVE = 2
const UNCATEGORISED = 'General'

const count = async (source: SqlDriver, sql: string): Promise<number> => (await source.get<{ n: number }>(sql))?.n ?? 0

export async function importVyapar(ctx: Ctx, actor: Actor, source: SqlDriver): Promise<VyaparReport> {
  const tables = new Set((await source.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")).map((r) => r.name))
  for (const needed of ['kb_items', 'kb_names', 'kb_transactions', 'kb_firms']) {
    if (!tables.has(needed)) throw new Error('This file is not a Vyapar backup.')
  }
  const sourceVersion = (await source.get<{ user_version: number }>('PRAGMA user_version'))?.user_version ?? 0

  return inTransaction(ctx, async (tx) => {
    const existing = (await tx.db.get<{ n: number }>('SELECT (SELECT COUNT(*) FROM products) + (SELECT COUNT(*) FROM customers) + (SELECT COUNT(*) FROM invoices) AS n'))?.n ?? 0
    if (existing > 0) throw new Error('Import is only for a new, empty shop. This shop already has products, customers or bills.')

    const changed: string[] = []
    const notCarried: string[] = []
    const report: VyaparReport = { sourceVersion, shopName: null, categories: 0, products: 0, productsWithStock: 0, stockUnits: 0, customers: 0, customersWhoOwe: 0, totalOwed: 0, changed, notCarried }

    // The shop ---------------------------------------------------------------
    const firms = await source.all<{ firm_name: string | null; firm_phone: string | null; firm_address: string | null; firm_gstin_number: string | null }>(
      'SELECT firm_name, firm_phone, firm_address, firm_gstin_number FROM kb_firms ORDER BY firm_id',
    )
    if (firms[0]) {
      report.shopName = text(firms[0].firm_name)
      await saveSettings(tx, actor, { storeName: text(firms[0].firm_name) ?? '', phone: text(firms[0].firm_phone) ?? '', address: text(firms[0].firm_address) ?? '', gstNumber: text(firms[0].firm_gstin_number) ?? '' })
    }
    if (firms.length > 1) notCarried.push(`${firms.length - 1} more firm(s) in Vyapar: only the first one's name and phone were taken.`)

    // Categories and products --------------------------------------------------
    const items = await source.all<Item>(
      `SELECT i.item_id, i.item_name, i.item_sale_unit_price, i.item_purchase_unit_price, i.item_stock_quantity, i.item_min_stock_quantity, i.item_location, i.item_code,
              i.item_hsn_sac_code, i.item_description, i.item_is_active, i.item_mrp, i.item_tax_type, t.tax_rate AS tax_rate,
              ${tables.has('kb_item_units') ? '(SELECT u.unit_short_name FROM kb_item_units u WHERE u.unit_id = i.base_unit_id)' : 'NULL'} AS unit,
              ${tables.has('kb_item_categories_mapping') ? '(SELECT c.item_category_name FROM kb_item_categories_mapping m JOIN kb_item_categories c ON c.item_category_id = m.category_id WHERE m.item_id = i.item_id ORDER BY m.id LIMIT 1)' : 'NULL'} AS category
         FROM kb_items i LEFT JOIN kb_tax_code t ON t.tax_code_id = i.item_tax_id
        WHERE i.item_type = ${VYAPAR_PRODUCT} ORDER BY i.item_id`,
    )
    const categoryIds = new Map<string, string>()
    const categoryFor = async (name: string): Promise<string> => {
      const key = name.toLowerCase()
      let id = categoryIds.get(key)
      if (!id) {
        id = await insertRow(tx, 'categories', { name })
        categoryIds.set(key, id)
        report.categories += 1
      }
      return id
    }
    const usedCodes = new Set<string>()
    const usedNames = new Map<string, number>()
    let noCode = 0, clashCode = 0, renamed = 0, uncategorised = 0, taxAdded = 0, aboveMrp = 0, negative = 0, inactive = 0
    for (const item of items) {
      let name = String(item.item_name ?? '').trim() || `Item ${item.item_id}`
      const seen = usedNames.get(name.toLowerCase()) ?? 0
      usedNames.set(name.toLowerCase(), seen + 1)
      if (seen > 0) { name = `${name} (${seen + 1})`; renamed += 1 }

      let barcode = cleanBarcode(item.item_code)
      if (!barcode) noCode += 1
      else if (usedCodes.has(barcode)) { barcode = ''; clashCode += 1 }
      while (!barcode || usedCodes.has(barcode)) barcode = shopBarcode(tx.device.billLetter)
      usedCodes.add(barcode)

      const rate = Number(item.tax_rate ?? 0) || 0
      let selling = Number(item.item_sale_unit_price ?? 0) || 0
      // Vyapar keeps a price either with or without tax; this app keeps the selling price with tax.
      if (rate > 0 && item.item_tax_type === TAX_EXCLUSIVE) { selling = Math.round(selling * (100 + rate)) / 100; taxAdded += 1 }
      let mrp = Number(item.item_mrp ?? 0) > 0 ? Number(item.item_mrp) : null
      if (mrp !== null && toPaise(selling) > toPaise(mrp)) { mrp = null; aboveMrp += 1 }
      const category = text(item.category)
      if (!category) uncategorised += 1
      const purchase = Math.max(Number(item.item_purchase_unit_price ?? 0) || 0, 0)
      const active = item.item_is_active === 0 ? 0 : 1
      if (!active) inactive += 1

      const id = await insertRow(tx, 'products', {
        name, barcode, category_id: await categoryFor(category ?? UNCATEGORISED), purchase_price_paise: toPaise(purchase), selling_price_paise: toPaise(Math.max(selling, 0)),
        mrp_paise: mrp === null ? null : toPaise(mrp), gst_rate: rate, hsn: text(item.item_hsn_sac_code), unit: text(item.unit) ?? 'Nos',
        low_stock_m: toMilli(Math.max(Number(item.item_min_stock_quantity ?? 0) || 0, 0)), shelf_location: text(item.item_location), description: text(item.item_description),
        search_key: searchKeyFor(name), active,
      })
      report.products += 1
      const stock = Number(item.item_stock_quantity ?? 0) || 0
      if (stock !== 0) {
        await addStockMovement(tx, actor, { productId: id, quantity: stock, kind: 'opening', reason: 'Stock in Vyapar on the day of import', unitCost: purchase })
        report.productsWithStock += 1
        report.stockUnits += stock
        if (stock < 0) negative += 1
      }
    }
    if (noCode) changed.push(`${noCode} products had no item code: each was given a shop code (BC…). Print a label to use it.`)
    if (clashCode) changed.push(`${clashCode} products had an item code already used by another product: each was given a new shop code.`)
    if (renamed) changed.push(`${renamed} products had the same name as another: a number was added to the name.`)
    if (uncategorised) changed.push(`${uncategorised} products had no category: they were put in "${UNCATEGORISED}".`)
    if (taxAdded) changed.push(`${taxAdded} products had a price without tax: the tax was added, because this app keeps selling prices with tax. Check them.`)
    if (aboveMrp) changed.push(`${aboveMrp} products had a selling price above their MRP: the MRP was left empty.`)
    if (negative) changed.push(`${negative} products had stock below zero in Vyapar: brought over as it was. Count them.`)
    if (inactive) changed.push(`${inactive} products were switched off in Vyapar: brought over switched off.`)

    // Parties ---------------------------------------------------------------------
    const parties = await source.all<{ name_id: number; full_name: string | null; phone_number: string | null; email: string | null; amount: number | null; address: string | null; name_gstin_number: string | null; name_state: string | null; pincode: string | null; credit_limit: number | null; credit_limit_enabled: number | null; name_is_active: number | null }>(
      `SELECT name_id, full_name, phone_number, email, amount, address, name_gstin_number, name_state, pincode, credit_limit, credit_limit_enabled, name_is_active
         FROM kb_names WHERE name_type = ${VYAPAR_PARTY} ORDER BY name_id`,
    )
    let weOwe = 0
    for (const party of parties) {
      const id = await insertRow(tx, 'customers', {
        name: String(party.full_name ?? '').trim() || `Customer ${party.name_id}`, phone: text(party.phone_number), email: text(party.email), address: text(party.address),
        gstin: text(party.name_gstin_number), state: text(party.name_state), pincode: text(party.pincode),
        credit_limit_paise: party.credit_limit_enabled ? toPaise(Math.max(Number(party.credit_limit ?? 0) || 0, 0)) : 0, active: party.name_is_active === 0 ? 0 : 1,
      })
      report.customers += 1
      const owed = toPaise(Number(party.amount ?? 0) || 0)
      if (owed !== 0) {
        await insertRow(tx, 'customer_ledger', { customer_id: id, amount_paise: owed, kind: 'opening', note: 'Balance in Vyapar on the day of import', user_id: actor.id, at: tx.now().toISOString() })
        if (owed > 0) { report.customersWhoOwe += 1; report.totalOwed += owed / 100 } else weOwe += 1
      }
    }
    if (weOwe) changed.push(`${weOwe} parties had a balance in their favour in Vyapar: brought over as an advance. If one of them is a supplier you owe, enter that under Suppliers instead.`)
    if (parties.length) changed.push('Vyapar does not say who is a customer and who is a supplier: every party was brought in as a customer.')

    // What stays behind -------------------------------------------------------------
    const sales = await count(source, `SELECT COUNT(*) AS n FROM kb_transactions WHERE txn_type = ${VYAPAR_SALE}`)
    if (sales) notCarried.push(`${sales} past sales: the bills stay in Vyapar. Stock and what customers owe were taken as they stand today.`)
    const expenses = await count(source, `SELECT COUNT(*) AS n FROM kb_transactions WHERE txn_type = ${VYAPAR_EXPENSE}`)
    if (expenses) notCarried.push(`${expenses} expenses.`)
    const others = await source.all<{ txn_type: number; n: number }>(`SELECT txn_type, COUNT(*) AS n FROM kb_transactions WHERE txn_type NOT IN (${VYAPAR_SALE}, ${VYAPAR_EXPENSE}) GROUP BY txn_type`)
    for (const other of others) notCarried.push(`${other.n} transactions of Vyapar kind ${other.txn_type}.`)
    const otherItems = await count(source, `SELECT COUNT(*) AS n FROM kb_items WHERE item_type <> ${VYAPAR_PRODUCT}`)
    if (otherItems) notCarried.push(`${otherItems} items that are not products (expense items, services).`)
    const otherNames = await count(source, `SELECT COUNT(*) AS n FROM kb_names WHERE name_type <> ${VYAPAR_PARTY}`)
    if (otherNames) notCarried.push(`${otherNames} expense categories.`)
    if (tables.has('kb_item_images')) {
      const photos = await count(source, 'SELECT COUNT(*) AS n FROM kb_item_images')
      if (photos) notCarried.push(`${photos} product photos.`)
    }
    if (tables.has('kb_item_categories_mapping')) {
      const multi = await count(source, 'SELECT COUNT(*) AS n FROM (SELECT item_id FROM kb_item_categories_mapping GROUP BY item_id HAVING COUNT(*) > 1)')
      if (multi) changed.push(`${multi} products were in more than one category: the first was kept.`)
    }

    report.totalOwed = Math.round(report.totalOwed * 100) / 100
    await logActivity(tx, actor, 'import:vyapar', { ...report, changed: changed.length, notCarried: notCarried.length }, true)
    return report
  })
}
