import * as ExpoSQLite from 'expo-sqlite'
import { drizzle } from 'drizzle-orm/expo-sqlite'
import * as schema from '../schema'
import migrationConfig from '../migrations'

let _sqlite: ExpoSQLite.SQLiteDatabase | null = null
let _db: ReturnType<typeof drizzle> | null = null
let _migrated = false

function runMigrations(sqlite: ExpoSQLite.SQLiteDatabase) {
  for (const entry of migrationConfig.journal.entries) {
    const key = 'm' + entry.idx.toString().padStart(4, '0')
    const sql = migrationConfig.migrations[key]
    if (!sql) {
      console.warn(`[db] missing migration: ${key} (${entry.tag})`)
      continue
    }
    const statements = sql.split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean)
    for (const stmt of statements) {
      try {
        sqlite.execSync(stmt)
      } catch (e) {
        const msg = String(e)
        if (msg.includes('already exists') || msg.includes('duplicate column name')) {
          console.warn(`[db] ${entry.tag}: skipping — ${msg}`)
        } else {
          console.error(`[db] migration ${entry.tag} failed:`, e)
          throw e
        }
      }
    }
  }
}

function ensureOpen() {
  if (!_sqlite) {
    _sqlite = ExpoSQLite.openDatabaseSync('bitacora.db')
    _db = drizzle(_sqlite, { schema })
  }
  return { sqlite: _sqlite, db: _db! }
}

export function getExpoSqliteDb() {
  const { sqlite, db } = ensureOpen()
  if (!_migrated) {
    _migrated = true
    runMigrations(sqlite)
  }
  return db
}

export function getExpoSqliteNative() {
  return ensureOpen().sqlite
}
