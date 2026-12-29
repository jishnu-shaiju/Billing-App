/*
 * The one door to SQLite. Everything in packages/data talks to this
 * interface, never to a SQLite library, so the same queries run on Android
 * (Capacitor SQLite) now and on a desktop (better-sqlite3) later.
 *
 * Rules for code that uses it:
 * - Inside `transaction(fn)`, use only the handle given to `fn`. Calling the
 *   outer driver from inside a transaction waits for that transaction to end,
 *   which never happens.
 * - Values are text, integers, reals, null or bytes. Booleans are stored as
 *   0 and 1; money as whole paise; quantities as whole thousandths.
 */

export type SqlValue = string | number | null | Uint8Array

export interface RunResult {
  /** Rows changed by the statement. */
  changes: number
}

export interface SqlDriver {
  /** One statement that changes rows. */
  run(sql: string, params?: readonly SqlValue[]): Promise<RunResult>
  /** Every row of a query. */
  all<T = Record<string, unknown>>(sql: string, params?: readonly SqlValue[]): Promise<T[]>
  /** The first row of a query, or undefined. */
  get<T = Record<string, unknown>>(sql: string, params?: readonly SqlValue[]): Promise<T | undefined>
  /** Several statements with no parameters (schema changes). */
  exec(sql: string): Promise<void>
  /** Runs `fn` so that all of it is saved or none of it. Transactions run one after another. */
  transaction<T>(fn: (tx: SqlDriver) => Promise<T>): Promise<T>
  close(): Promise<void>
}

/**
 * What a platform must supply: plain statement execution on one connection.
 * `serialized()` turns it into a SqlDriver with queued transactions.
 */
export interface RawConnection {
  run(sql: string, params: readonly SqlValue[]): Promise<RunResult>
  all(sql: string, params: readonly SqlValue[]): Promise<unknown[]>
  exec(sql: string): Promise<void>
  close(): Promise<void>
  /** For platforms that must start and end a transaction through their own calls (Android). Without them BEGIN, COMMIT and ROLLBACK are sent as statements. */
  begin?(): Promise<void>
  commit?(): Promise<void>
  rollback?(): Promise<void>
}

/**
 * One connection shared by the whole app. Each top-level call and each
 * transaction waits for the one before it, so a statement can never land
 * inside somebody else's transaction.
 */
export function serialized(raw: RawConnection): SqlDriver {
  let tail: Promise<unknown> = Promise.resolve()
  const enqueue = <T>(work: () => Promise<T>): Promise<T> => {
    const result = tail.then(work, work)
    tail = result.catch(() => undefined)
    return result
  }

  const direct: SqlDriver = {
    run: (sql, params = []) => raw.run(sql, params),
    all: <T>(sql: string, params: readonly SqlValue[] = []) => raw.all(sql, params) as Promise<T[]>,
    get: async <T>(sql: string, params: readonly SqlValue[] = []) => ((await raw.all(sql, params)) as T[])[0],
    exec: (sql) => raw.exec(sql),
    // Already inside a transaction: the inner work is simply part of it.
    transaction: (fn) => fn(direct),
    close: async () => {
      throw new Error('Close the database from outside a transaction.')
    },
  }

  return {
    run: (sql, params = []) => enqueue(() => raw.run(sql, params)),
    all: <T>(sql: string, params: readonly SqlValue[] = []) => enqueue(() => raw.all(sql, params) as Promise<T[]>),
    get: <T>(sql: string, params: readonly SqlValue[] = []) => enqueue(async () => ((await raw.all(sql, params)) as T[])[0]),
    exec: (sql) => enqueue(() => raw.exec(sql)),
    transaction: <T>(fn: (tx: SqlDriver) => Promise<T>) =>
      enqueue(async () => {
        await (raw.begin ? raw.begin() : raw.exec('BEGIN IMMEDIATE'))
        try {
          const value = await fn(direct)
          await (raw.commit ? raw.commit() : raw.exec('COMMIT'))
          return value
        } catch (error) {
          await (raw.rollback ? raw.rollback() : raw.exec('ROLLBACK'))
          throw error
        }
      }),
    close: () => enqueue(() => raw.close()),
  }
}
