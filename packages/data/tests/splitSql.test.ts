import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { MIGRATIONS } from '../src/index'
import { splitSql } from '../src/splitSql'

describe('cutting a script into statements', () => {
  it('cuts at semicolons and drops comments and empty statements', () => {
    expect(splitSql('CREATE TABLE a (x); -- note; with a semicolon\n/* more; */ INSERT INTO a VALUES (1);;\n')).toEqual(['CREATE TABLE a (x)', 'INSERT INTO a VALUES (1)'])
  })

  it('leaves semicolons and dashes inside quoted text alone', () => {
    expect(splitSql(`INSERT INTO a VALUES ('one; two -- three', 'it''s; fine'); SELECT "odd;name" FROM a`)).toEqual([`INSERT INTO a VALUES ('one; two -- three', 'it''s; fine')`, 'SELECT "odd;name" FROM a'])
  })

  it('keeps a trigger whole', () => {
    const trigger = `CREATE TRIGGER t AFTER INSERT ON a WHEN NEW.x IS NULL\nBEGIN\n  UPDATE a SET x = 1;\n  SELECT RAISE(ABORT, 'no; never');\nEND`
    expect(splitSql(`${trigger};\nCREATE TABLE b (y);`)).toEqual([trigger, 'CREATE TABLE b (y)'])
  })

  it('does not take a column called "end" or CASE … END for the end of a script', () => {
    expect(splitSql('SELECT CASE WHEN x THEN 1 ELSE 2 END; SELECT 2')).toEqual(['SELECT CASE WHEN x THEN 1 ELSE 2 END', 'SELECT 2'])
  })

  it('run one by one, the schema comes out the same as run in one go', () => {
    const whole = new Database(':memory:')
    const pieces = new Database(':memory:')
    for (const migration of MIGRATIONS) {
      whole.exec(migration.sql)
      for (const statement of splitSql(migration.sql)) pieces.prepare(statement).run()
    }
    const schema = (db: Database.Database) => db.prepare("SELECT type, name, sql FROM sqlite_master ORDER BY type, name").all().map((r) => ({ ...(r as object), sql: String((r as { sql: string | null }).sql ?? '').replace(/--[^\n]*/g, '').replace(/\s+/g, ' ') }))
    expect(schema(pieces)).toEqual(schema(whole))
    expect(schema(pieces).length).toBeGreaterThan(60)
  })
})
