import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { betterSqliteDriver } from '../src/drivers/betterSqlite'

async function driver() {
  const db = betterSqliteDriver(new Database(':memory:'))
  await db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)')
  return db
}

describe('the database interface', () => {
  it('runs statements and reads rows', async () => {
    const db = await driver()
    expect((await db.run('INSERT INTO t (v) VALUES (?), (?)', ['a', 'b'])).changes).toBe(2)
    expect(await db.all('SELECT v FROM t ORDER BY id')).toEqual([{ v: 'a' }, { v: 'b' }])
    expect(await db.get('SELECT v FROM t WHERE id = ?', [2])).toEqual({ v: 'b' })
    expect(await db.get('SELECT v FROM t WHERE id = ?', [9])).toBeUndefined()
  })

  it('saves all of a transaction or none of it', async () => {
    const db = await driver()
    await db.transaction(async (tx) => {
      await tx.run("INSERT INTO t (v) VALUES ('kept')")
    })
    await expect(
      db.transaction(async (tx) => {
        await tx.run("INSERT INTO t (v) VALUES ('lost')")
        throw new Error('stop')
      }),
    ).rejects.toThrow('stop')
    expect(await db.all('SELECT v FROM t')).toEqual([{ v: 'kept' }])
  })

  it('keeps other work out of a running transaction', async () => {
    const db = await driver()
    const order: string[] = []
    const slow = db.transaction(async (tx) => {
      await tx.run("INSERT INTO t (v) VALUES ('first')")
      await new Promise((resolve) => setTimeout(resolve, 20))
      order.push('transaction ends')
      throw new Error('rolled back')
    })
    const outside = db.run("INSERT INTO t (v) VALUES ('outside')").then(() => order.push('outside ran'))
    await expect(slow).rejects.toThrow('rolled back')
    await outside
    expect(order).toEqual(['transaction ends', 'outside ran'])
    // Had the outside insert landed inside the transaction, the rollback would have taken it too.
    expect(await db.all('SELECT v FROM t')).toEqual([{ v: 'outside' }])
  })

  it('treats a transaction inside a transaction as part of it', async () => {
    const db = await driver()
    await expect(
      db.transaction(async (tx) => {
        await tx.transaction(async (inner) => {
          await inner.run("INSERT INTO t (v) VALUES ('inner')")
        })
        throw new Error('outer fails')
      }),
    ).rejects.toThrow('outer fails')
    expect(await db.all('SELECT v FROM t')).toEqual([])
  })

  it('carries on after a failed statement', async () => {
    const db = await driver()
    await expect(db.run('INSERT INTO missing (v) VALUES (1)')).rejects.toThrow()
    expect((await db.run("INSERT INTO t (v) VALUES ('ok')")).changes).toBe(1)
  })
})
