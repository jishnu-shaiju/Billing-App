import { logActivity } from './activity'
import { inTransaction, insertRow, ShopError, softDelete, text, updateRow, type Actor, type Ctx } from './context'
import { toMilli, fromMilli } from './units'

export interface Category {
  id: string
  name: string
  description: string | null
  parentId: string | null
  defaultGstRate: number | null
  defaultHsn: string | null
  defaultUnit: string | null
  defaultLowStock: number | null
  defaultSupplierId: string | null
  color: string | null
  tillOrder: number | null
  productCount: number
}

export interface CategoryInput {
  name: string
  description?: string | null
  parentId?: string | null
  defaultGstRate?: number | null
  defaultHsn?: string | null
  defaultUnit?: string | null
  defaultLowStock?: number | null
  defaultSupplierId?: string | null
  color?: string | null
  tillOrder?: number | null
}

interface Row {
  id: string; name: string; description: string | null; parent_id: string | null; default_gst_rate: number | null; default_hsn: string | null
  default_unit: string | null; default_low_stock_m: number | null; default_supplier_id: string | null; color: string | null; till_order: number | null; product_count: number
}

const toCategory = (r: Row): Category => ({
  id: r.id, name: r.name, description: r.description, parentId: r.parent_id, defaultGstRate: r.default_gst_rate, defaultHsn: r.default_hsn, defaultUnit: r.default_unit,
  defaultLowStock: r.default_low_stock_m === null ? null : fromMilli(r.default_low_stock_m), defaultSupplierId: r.default_supplier_id, color: r.color, tillOrder: r.till_order, productCount: r.product_count,
})

export async function listCategories(ctx: Ctx): Promise<Category[]> {
  const rows = await ctx.db.all<Row>(
    `SELECT c.*, (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id AND p.deleted_at IS NULL) AS product_count
       FROM categories c WHERE c.deleted_at IS NULL ORDER BY c.till_order IS NULL, c.till_order, c.name`,
  )
  return rows.map(toCategory)
}

function columns(input: Partial<CategoryInput>) {
  return {
    name: input.name === undefined ? undefined : String(input.name).trim(),
    description: input.description === undefined ? undefined : text(input.description),
    parent_id: input.parentId,
    default_gst_rate: input.defaultGstRate,
    default_hsn: input.defaultHsn === undefined ? undefined : text(input.defaultHsn),
    default_unit: input.defaultUnit === undefined ? undefined : text(input.defaultUnit),
    default_low_stock_m: input.defaultLowStock === undefined ? undefined : input.defaultLowStock === null ? null : toMilli(input.defaultLowStock),
    default_supplier_id: input.defaultSupplierId,
    color: input.color === undefined ? undefined : text(input.color),
    till_order: input.tillOrder,
  }
}

async function assertNameFree(ctx: Ctx, name: string, exceptId?: string): Promise<void> {
  if (!name) throw new ShopError('Type a name for the category.')
  const clash = await ctx.db.get<{ id: string }>('SELECT id FROM categories WHERE name = ? AND deleted_at IS NULL AND id <> ?', [name, exceptId ?? ''])
  if (clash) throw new ShopError('A category named "{name}" already exists.', { name })
}

export async function createCategory(ctx: Ctx, actor: Actor, input: CategoryInput): Promise<string> {
  return inTransaction(ctx, async (tx) => {
    const values = columns(input)
    await assertNameFree(tx, values.name ?? '')
    const id = await insertRow(tx, 'categories', values)
    await logActivity(tx, actor, 'categories:create', { id, name: values.name })
    return id
  })
}

export async function updateCategory(ctx: Ctx, actor: Actor, id: string, input: Partial<CategoryInput>): Promise<void> {
  await inTransaction(ctx, async (tx) => {
    const values = columns(input)
    if (values.name !== undefined) await assertNameFree(tx, values.name, id)
    if (input.parentId === id) throw new ShopError('A category cannot be inside itself.')
    if (!(await updateRow(tx, 'categories', id, values))) throw new ShopError('This category no longer exists.')
    await logActivity(tx, actor, 'categories:update', { id, ...input })
  })
}

/** Removes an empty category. One with products needs `moveProductsTo`. */
export async function deleteCategory(ctx: Ctx, actor: Actor, id: string, moveProductsTo?: string): Promise<void> {
  await inTransaction(ctx, async (tx) => {
    const used = (await tx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM products WHERE category_id = ? AND deleted_at IS NULL', [id]))?.n ?? 0
    if (used > 0) {
      if (!moveProductsTo || moveProductsTo === id) throw new ShopError('This category has {used} products. Choose where to move them.', { used })
      const target = await tx.db.get<{ id: string }>('SELECT id FROM categories WHERE id = ? AND deleted_at IS NULL', [moveProductsTo])
      if (!target) throw new ShopError('The category to move the products to no longer exists.')
      await tx.db.run('UPDATE products SET category_id = ?, updated_at = ?, device_id = ? WHERE category_id = ? AND deleted_at IS NULL', [moveProductsTo, tx.now().toISOString(), tx.device.id, id])
    }
    await tx.db.run('UPDATE categories SET parent_id = NULL, updated_at = ?, device_id = ? WHERE parent_id = ? AND deleted_at IS NULL', [tx.now().toISOString(), tx.device.id, id])
    if (!(await softDelete(tx, 'categories', id))) throw new ShopError('This category no longer exists.')
    await logActivity(tx, actor, 'categories:delete', { id, moved: used, to: moveProductsTo ?? null }, true)
  })
}
