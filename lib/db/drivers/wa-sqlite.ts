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
    let skipped = 0
    for (const stmt of statements) {
      try {
        sqlite.execSync(stmt)
      } catch (e) {
        const msg = String(e)
        // Migrations re-run on every launch (no applied-migrations table).
        // Treat already-applied DDL as success so restarts stay idempotent:
        // CREATE → "already exists", ADD COLUMN → "duplicate column name",
        // DROP COLUMN → "no such column".
        if (
          msg.includes('already exists') ||
          msg.includes('duplicate column name') ||
          msg.includes('no such column')
        ) {
          skipped++
        } else {
          console.error(`[db] migration ${entry.tag} failed:`, e)
          throw e
        }
      }
    }
    if (skipped > 0) {
      console.log(`[db] ${entry.tag}: ${skipped} statement(s) skipped (already applied)`)
    }
  }
}

function ensureOpen() {
  if (typeof navigator !== 'undefined') {
    navigator.storage.getDirectory().catch(() => {
      console.error('[wa-sqlite] OPFS unavailable — SQLite will not persist on web')
    })
  }
  if (!_sqlite) {
    _sqlite = ExpoSQLite.openDatabaseSync('bitacora.db')
    _db = drizzle(_sqlite, { schema })
  }
  return { sqlite: _sqlite, db: _db! }
}

export function getWaSqliteDb() {
  const { sqlite, db } = ensureOpen()
  if (!_migrated) {
    _migrated = true
    runMigrations(sqlite)
  }
  return db
}

export function getWaSqliteNative() {
  return ensureOpen().sqlite
}
