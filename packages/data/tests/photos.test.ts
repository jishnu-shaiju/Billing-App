import { describe, expect, it } from 'vitest'
import { getPhoto, MAX_PHOTO_CHARS, ownersWithPhoto, removePhoto, setPhoto, SHOP_LOGO } from '../src/photos'
import { MIGRATIONS } from '../src/schema'
import { shopContext } from '../src/index'
import { freshDatabase } from './helpers'

const open = async () => ({ ctx: shopContext(await freshDatabase()) })

const actor = { id: 'u1', name: 'Sneha' }
const tiny = { mime: 'image/jpeg', data: 'AAAA', width: 2, height: 2 }

describe('photos', () => {
  it('are a second schema version, so a phone that has data gains them', () => {
    expect(MIGRATIONS.map((m) => m.version)).toEqual([1, 2])
  })

  it('keeps one picture of a thing; a new one replaces it without a real delete', async () => {
    const { ctx } = await open()
    expect(await getPhoto(ctx, 'product', 'p1')).toBeNull()
    await setPhoto(ctx, actor, 'product', 'p1', tiny)
    await setPhoto(ctx, actor, 'product', 'p1', { ...tiny, data: 'BBBB' })
    expect(await getPhoto(ctx, 'product', 'p1')).toMatchObject({ ownerKind: 'product', ownerId: 'p1', data: 'BBBB', mime: 'image/jpeg', width: 2 })
    const rows = await ctx.db.all<{ deleted_at: string | null }>('SELECT deleted_at FROM photos ORDER BY created_at, id')
    expect(rows).toHaveLength(2)
    expect(rows.filter((row: { deleted_at: string | null }) => row.deleted_at === null)).toHaveLength(1)
  })

  it('keeps pictures of different things apart, and says which have one', async () => {
    const { ctx } = await open()
    await setPhoto(ctx, actor, 'product', 'p1', tiny)
    await setPhoto(ctx, actor, 'shop', SHOP_LOGO, { ...tiny, mime: 'image/png' })
    expect([...(await ownersWithPhoto(ctx, 'product', ['p1', 'p2']))]).toEqual(['p1'])
    expect((await getPhoto(ctx, 'shop', SHOP_LOGO))?.mime).toBe('image/png')
    expect(await getPhoto(ctx, 'purchase', 'p1')).toBeNull()
  })

  it('removes a picture by putting it aside', async () => {
    const { ctx } = await open()
    await setPhoto(ctx, actor, 'product', 'p1', tiny)
    expect(await removePhoto(ctx, actor, 'product', 'p1')).toBe(true)
    expect(await removePhoto(ctx, actor, 'product', 'p1')).toBe(false)
    expect(await getPhoto(ctx, 'product', 'p1')).toBeNull()
    expect(await ctx.db.all('SELECT id FROM photos')).toHaveLength(1)
  })

  it('refuses what is not a small picture', async () => {
    const { ctx } = await open()
    await expect(setPhoto(ctx, actor, 'product', 'p1', { ...tiny, mime: 'image/gif' })).rejects.toThrow('The photo must be a JPEG or PNG picture.')
    await expect(setPhoto(ctx, actor, 'product', 'p1', { ...tiny, data: 'not base64!' })).rejects.toThrow('The photo could not be read. Take it again.')
    await expect(setPhoto(ctx, actor, 'product', 'p1', { ...tiny, data: 'A'.repeat(MAX_PHOTO_CHARS + 1) })).rejects.toThrow('The photo is too big. Take it again.')
    await expect(setPhoto(ctx, actor, 'product', '', tiny)).rejects.toThrow('Save it first, then add the photo.')
  })
})
