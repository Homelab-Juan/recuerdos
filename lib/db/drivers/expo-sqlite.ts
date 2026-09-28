import * as ExpoSQLite from 'expo-sqlite'
import { Platform } from 'react-native'
import { drizzle } from 'drizzle-orm/expo-sqlite'
import * as schema from '../schema'
import migrationConfig from '../migrations'
import { measurePerformanceSync, recordPerformanceEvent, measurePerformance } from '@/lib/performance/diagnostics'

let _sqlite: ExpoSQLite.SQLiteDatabase | null = null
let _db: ReturnType<typeof drizzle> | null = null
let _migrated = false

function runMigrations(sqlite: ExpoSQLite.SQLiteDatabase) {
  const startedAt = globalThis.performance?.now?.() ?? Date.now()
  const targetVersion = migrationConfig.journal.entries.length
  const currentVersion = Number(sqlite.getFirstSync<{ user_version: number }>('PRAGMA user_version')?.user_version ?? 0)
  if (currentVersion >= targetVersion) return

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
        const msg = (e as Error)?.message ?? String(e)
        // Migrations re-run on every launch (no applied-migrations table).
        // Treat already-applied DDL as success so restarts stay idempotent:
        // CREATE → "already exists", ADD COLUMN → "duplicate column name",
        // DROP COLUMN → "no such column", DROP INDEX → "no such index".
        if (
          msg.includes('already exists') ||
          msg.includes('duplicate column name') ||
          msg.includes('no such column') ||
          msg.includes('no such index')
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
  sqlite.execSync(`PRAGMA user_version = ${targetVersion}`)
  const finishedAt = globalThis.performance?.now?.() ?? Date.now()
  recordPerformanceEvent({ name: 'sqlite.migrations', durationMs: finishedAt - startedAt })
}

function ensureOpen() {
  if (!_sqlite) {
    _sqlite = ExpoSQLite.openDatabaseSync('bitacora.db')
    // Proxy only the native Android driver. Disabled mode returns the native
    // object directly, preserving the existing hot path and method identity.
    if (Platform.OS === 'android' && (process.env.EXPO_PUBLIC_RECUERDOS_PERF === '1' || (globalThis as any).__RECUERDOS_PERF__ === true)) {
      const native = _sqlite
      _sqlite = new Proxy(native, {
        get(target, property, receiver) {
          const value = Reflect.get(target, property, receiver)
          if (!['runAsync', 'getAllAsync', 'getFirstAsync', 'execAsync', 'execSync'].includes(String(property)) || typeof value !== 'function') return value
          return (...args: unknown[]) => {
            const operation = () => Reflect.apply(value, target, args)
            if (String(property) === 'execSync') return measurePerformanceSync('sqlite.execSync', operation)
            return measurePerformance(`sqlite.${String(property)}`, async () => {
              const result = await operation()
              return result
            }, { args: args.length })
          }
        },
      })
    }
    _db = drizzle(_sqlite, { schema })
  }
  return { sqlite: _sqlite, db: _db! }
}

/**
 * Run migrations if they have not run yet.
 *
 * `getExpoSqliteDb()` is synchronous, so it migrates inline before returning.
 * The raw accessor is async, so it awaits the same work rather than handing
 * back a handle whose schema may not exist yet.
 */
function ensureMigrated() {
  if (_migrated) return
  _migrated = true
  runMigrations(ensureOpen().sqlite)
}

export function getExpoSqliteDb() {
  ensureMigrated()
  return ensureOpen().db
}

export async function getExpoSqliteNative() {
  ensureMigrated()
  return ensureOpen().sqlite
}
