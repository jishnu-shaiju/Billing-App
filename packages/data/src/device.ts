import type { SqlDriver } from './driver'
import { newId } from './ids'

/*
 * This install. The id is made once, the first time the app opens its
 * database, and stamps every row this phone writes. The bill letter goes
 * into this phone's bill numbers (INV-A-2627-00001).
 */

export interface Device {
  id: string
  name: string
  billLetter: string
}

const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'

export const isBillLetter = (value: unknown): value is string => typeof value === 'string' && /^[A-Z0-9]$/.test(value)

export async function ensureDevice(db: SqlDriver, name = 'Phone 1', now: () => Date = () => new Date()): Promise<Device> {
  return db.transaction(async (tx) => {
    const saved = await tx.get<{ value: string }>("SELECT value FROM local_meta WHERE key = 'device_id'")
    if (saved) {
      const row = await tx.get<{ id: string; name: string; bill_letter: string }>('SELECT id, name, bill_letter FROM devices WHERE id = ?', [saved.value])
      if (row) return { id: row.id, name: row.name, billLetter: row.bill_letter }
    }
    const taken = new Set((await tx.all<{ bill_letter: string }>('SELECT bill_letter FROM devices WHERE deleted_at IS NULL')).map((r) => r.bill_letter))
    const letter = [...LETTERS].find((l) => !taken.has(l))
    if (!letter) throw new Error('No bill letter is free for this phone.')
    const id = saved?.value ?? newId(now().getTime())
    const at = now().toISOString()
    await tx.run('INSERT INTO devices (id, name, bill_letter, created_at, updated_at, device_id) VALUES (?, ?, ?, ?, ?, ?)', [id, name, letter, at, at, id])
    await tx.run("INSERT OR REPLACE INTO local_meta (key, value) VALUES ('device_id', ?)", [id])
    return { id, name, billLetter: letter }
  })
}
