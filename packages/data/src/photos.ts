import { inTransaction, insertRow, ShopError, softDelete, type Actor, type Ctx } from './context'

/*
 * Small pictures kept inside the shop's data: a product's photo, the shop's
 * logo, a photo of a supplier's bill. They live in the database so that a
 * backup carries them and a restore brings them back. The phone makes a
 * picture small before it gets here; a big one is refused.
 */

export type PhotoOwner = 'product' | 'shop' | 'purchase'

export interface Photo {
  id: string
  ownerKind: PhotoOwner
  ownerId: string
  mime: string
  /** base64, without the "data:" prefix. */
  data: string
  width: number
  height: number
}

export interface PhotoInput {
  mime: string
  data: string
  width?: number
  height?: number
}

/** The owner id of the one shop logo. */
export const SHOP_LOGO = 'logo'
/** About 300 KB of picture. */
export const MAX_PHOTO_CHARS = 400_000

interface Row { id: string; owner_kind: PhotoOwner; owner_id: string; mime: string; data: string; width: number; height: number }
const photoOf = (row: Row): Photo => ({ id: row.id, ownerKind: row.owner_kind, ownerId: row.owner_id, mime: row.mime, data: row.data, width: row.width, height: row.height })

/** Keeps a picture of one thing; the picture kept before is put aside. */
export async function setPhoto(ctx: Ctx, _actor: Actor, ownerKind: PhotoOwner, ownerId: string, input: PhotoInput): Promise<string> {
  if (!ownerId) throw new ShopError('Save it first, then add the photo.')
  if (input.mime !== 'image/jpeg' && input.mime !== 'image/png') throw new ShopError('The photo must be a JPEG or PNG picture.')
  if (!input.data || !/^[A-Za-z0-9+/=]+$/.test(input.data)) throw new ShopError('The photo could not be read. Take it again.')
  if (input.data.length > MAX_PHOTO_CHARS) throw new ShopError('The photo is too big. Take it again.')
  return inTransaction(ctx, async (tx) => {
    const old = await tx.db.all<{ id: string }>('SELECT id FROM photos WHERE owner_kind = ? AND owner_id = ? AND deleted_at IS NULL', [ownerKind, ownerId])
    for (const row of old) await softDelete(tx, 'photos', row.id)
    return insertRow(tx, 'photos', { owner_kind: ownerKind, owner_id: ownerId, mime: input.mime, data: input.data, width: Math.round(input.width ?? 0), height: Math.round(input.height ?? 0) })
  })
}

export async function getPhoto(ctx: Ctx, ownerKind: PhotoOwner, ownerId: string): Promise<Photo | null> {
  const row = await ctx.db.get<Row>('SELECT id, owner_kind, owner_id, mime, data, width, height FROM photos WHERE owner_kind = ? AND owner_id = ? AND deleted_at IS NULL ORDER BY created_at DESC, id DESC LIMIT 1', [ownerKind, ownerId])
  return row ? photoOf(row) : null
}

/** Puts the picture aside. True when there was one. */
export async function removePhoto(ctx: Ctx, _actor: Actor, ownerKind: PhotoOwner, ownerId: string): Promise<boolean> {
  return inTransaction(ctx, async (tx) => {
    const old = await tx.db.all<{ id: string }>('SELECT id FROM photos WHERE owner_kind = ? AND owner_id = ? AND deleted_at IS NULL', [ownerKind, ownerId])
    for (const row of old) await softDelete(tx, 'photos', row.id)
    return old.length > 0
  })
}

/** Which of these have a picture: for lists, so a row only asks for a picture that exists. */
export async function ownersWithPhoto(ctx: Ctx, ownerKind: PhotoOwner, ownerIds: readonly string[]): Promise<Set<string>> {
  const found = new Set<string>()
  for (let start = 0; start < ownerIds.length; start += 200) {
    const part = ownerIds.slice(start, start + 200)
    const rows = await ctx.db.all<{ owner_id: string }>(`SELECT DISTINCT owner_id FROM photos WHERE owner_kind = ? AND deleted_at IS NULL AND owner_id IN (${part.map(() => '?').join(',')})`, [ownerKind, ...part])
    for (const row of rows) found.add(row.owner_id)
  }
  return found
}
