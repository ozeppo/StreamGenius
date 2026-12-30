import Database from 'better-sqlite3'
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { resolve } from 'node:path'
import { config } from './config.ts'
import * as schema from './schema.ts'

// Live bindings: restoring a backup closes and reopens the file, and every importer sees the new handle.
export let sqlite: Database.Database
export let db: BetterSQLite3Database<typeof schema>

export function openDb(file = config.dbFile) {
  sqlite = new Database(file)
  sqlite.pragma('journal_mode = WAL')
  sqlite.pragma('synchronous = NORMAL')
  sqlite.pragma('foreign_keys = ON')
  sqlite.pragma('busy_timeout = 5000')
  db = drizzle(sqlite, { schema })
  migrate(db, { migrationsFolder: resolve(import.meta.dirname, '../migrations') })
}

export const all = <T>(sql: string, ...args: unknown[]) => sqlite.prepare(sql).all(...args) as T[]
export const one = <T>(sql: string, ...args: unknown[]) => sqlite.prepare(sql).get(...args) as T | undefined
export const run = (sql: string, ...args: unknown[]) => sqlite.prepare(sql).run(...args)
export const tx = <T>(fn: () => T): T => sqlite.transaction(fn)()
