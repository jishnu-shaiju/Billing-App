import { unzipSync } from 'fflate'
import { importVyapar, importVyaparExpenses, type Actor, type VyaparReport } from '@shop/data'
import type { Shop } from '../platform/boot'
import type { PickedFile } from '../platform/types'

const TEMP = 'vyapar-import.vyp'
const MAX_BYTES = 200 * 1024 * 1024

async function readAll(file: PickedFile): Promise<Uint8Array> {
  const parts: Uint8Array[] = []
  let total = 0
  for (;;) {
    const part = await file.source.read(1024 * 1024)
    if (part.length > 0) {
      parts.push(part)
      total += part.length
      if (total > MAX_BYTES) throw new Error('This file is too large to be a Vyapar backup.')
    }
    if (part.length < 1024 * 1024) break
  }
  const all = new Uint8Array(total)
  let at = 0
  for (const part of parts) { all.set(part, at); at += part.length }
  return all
}

const isSqlite = (bytes: Uint8Array) => new TextDecoder().decode(bytes.subarray(0, 15)) === 'SQLite format 3'

/** The database inside a Vyapar backup: a .vyb is a zip holding one .vyp, which is an SQLite file. A .vyp given directly also works. */
export function vyaparDatabase(bytes: Uint8Array): Uint8Array {
  if (isSqlite(bytes)) return bytes
  let entries: Record<string, Uint8Array>
  try {
    entries = unzipSync(bytes, { filter: (entry) => /\.vyp$/i.test(entry.name) })
  } catch {
    throw new Error('This file is not a Vyapar backup.')
  }
  const inner = Object.values(entries).find(isSqlite)
  if (!inner) throw new Error('This file is not a Vyapar backup.')
  return inner
}

export interface VyaparFileReport extends VyaparReport {
  /** Expenses brought over, and what they add up to. */
  expenses: number
  expensesTotal: number
}

/** Brings products, stock, categories, customers and expenses from a Vyapar backup file into this (empty) shop. */
export async function importVyaparFile(shop: Shop, actor: Actor, file: PickedFile): Promise<VyaparFileReport> {
  const database = vyaparDatabase(await readAll(file))
  const chunk = 512 * 1024
  try {
    for (let at = 0; at < database.length || at === 0; at += chunk) {
      await shop.platform.files.writeTemp(TEMP, database.subarray(at, at + chunk), at > 0)
    }
    const source = await shop.platform.openForeignDatabase(TEMP)
    try {
      const report = await importVyapar(shop.ctx, actor, source)
      const spent = await importVyaparExpenses(shop.ctx, actor, source)
      // The first pass lists expenses as left behind; the second pass has now brought them.
      const notCarried = [...report.notCarried.filter((line) => !/^\d+ expenses\.$|expense categories\.$/.test(line)), ...spent.notCarried]
      return { ...report, notCarried, expenses: spent.expenses, expensesTotal: spent.total }
    } finally {
      await source.close().catch(() => undefined)
    }
  } finally {
    await shop.platform.files.deleteTemp(TEMP).catch(() => undefined)
  }
}
