import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { betterSqliteDriver } from '../src/drivers/betterSqlite'
import { currentVersion, migrate, MIGRATIONS, openDatabase, type Migration } from '../src/index'

const memory = () => betterSqliteDriver(new Database(':memory:'))

describe('schema versions', () => {
  it('brings an empty database to the newest version, once', async () => {
    const db = memory()
    const first = await migrate(db, MIGRATIONS)
    expect(first).toEqual({ from: 0, to: MIGRATIONS.length, applied: MIGRATIONS.map((m) => m.version) })
    const again = await migrate(db, MIGRATIONS)
    expect(again.applied).toEqual([])
    expect(await currentVersion(db)).toBe(MIGRATIONS.length)
  })

  it('applies a later version on top of an older database', async () => {
    const db = memory()
    await migrate(db, MIGRATIONS)
    const next: Migration = { version: MIGRATIONS.length + 1, name: 'test', sql: 'CREATE TABLE later (id TEXT PRIMARY KEY);' }
    const result = await migrate(db, [...MIGRATIONS, next])
    expect(result.applied).toEqual([next.version])
    expect(await db.all("SELECT name FROM sqlite_master WHERE name = 'later'")).toHaveLength(1)
  })

  it('leaves nothing behind when a version fails half way', async () => {
    const db = memory()
    await migrate(db, MIGRATIONS)
    const broken: Migration = { version: MIGRATIONS.length + 1, name: 'broken', sql: 'CREATE TABLE half (id TEXT); CREATE TABLE half (id TEXT);' }
    await expect(migrate(db, [...MIGRATIONS, broken])).rejects.toThrow()
    expect(await db.all("SELECT name FROM sqlite_master WHERE name = 'half'")).toHaveLength(0)
    expect(await currentVersion(db)).toBe(MIGRATIONS.length)
  })

  it('refuses data made by a newer app', async () => {
    const db = memory()
    const next: Migration = { version: MIGRATIONS.length + 1, name: 'future', sql: 'CREATE TABLE future (id TEXT);' }
    await migrate(db, [...MIGRATIONS, next])
    await expect(migrate(db, MIGRATIONS)).rejects.toThrow(/newer version/)
  })

  it('refuses a list with a gap', async () => {
    await expect(migrate(memory(), [{ version: 2, name: 'gap', sql: '' }])).rejects.toThrow(/without gaps/)
  })

  it('gives each install one device id and keeps it', async () => {
    const db = memory()
    const first = await openDatabase(db, { deviceName: 'Counter phone' })
    const second = await openDatabase(db)
    expect(second.device).toEqual(first.device)
    expect(first.device.billLetter).toBe('A')
    expect(first.device.name).toBe('Counter phone')
    expect(await db.all('SELECT id FROM devices')).toHaveLength(1)
  })
})
