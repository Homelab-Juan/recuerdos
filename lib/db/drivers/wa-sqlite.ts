import * as ExpoSQLite from 'expo-sqlite'
import { drizzle } from './wa-sqlite-async'
import * as schema from '../schema'
import migrationConfig from '../migrations'

let _sqlite: ExpoSQLite.SQLiteDatabase | null = null
let _db: ReturnType<typeof drizzle> | null = null
let _migrated = false

async function runMigrations(sqlite: ExpoSQLite.SQLiteDatabase) {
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
        await sqlite.execAsync(stmt)
      } catch (e) {
        const msg = (e as Error)?.message ?? String(e)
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

async function ensureOpen() {
  if (!_sqlite) {
    // Use :memory: on web — AccessHandlePoolVFS + OPFS is unreliable in the
    // current expo-sqlite web build. Data is re-pulled from Convex on each
    // page load via the sync engine.
    _sqlite = await ExpoSQLite.openDatabaseAsync(':memory:')
    _db = drizzle(_sqlite, { schema })
  }
  return { sqlite: _sqlite, db: _db! }
}

export async function getWaSqliteDb() {
  const { sqlite, db } = await ensureOpen()
  if (!_migrated) {
    _migrated = true
    await runMigrations(sqlite)
  }
  return db
}

export async function getWaSqliteNative() {
  return (await ensureOpen()).sqlite
}
