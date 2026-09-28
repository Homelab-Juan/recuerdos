import * as ExpoSQLite from 'expo-sqlite'
import { drizzle } from './wa-sqlite-async'
import { openWebDb, type WebDbMode } from './webPersistence'
import * as schema from '../schema'
import migrationConfig from '../migrations'

const WEB_DB_NAME = 'bitacora.db'

let _sqlite: ExpoSQLite.SQLiteDatabase | null = null
let _db: ReturnType<typeof drizzle> | null = null
let _migrated = false
let _openPromise: Promise<ExpoSQLite.SQLiteDatabase> | null = null
let _migrationPromise: Promise<void> | null = null
let _mode: WebDbMode | null = null

function isVfsError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err)
  return (
    msg.includes('Invalid VFS state') ||
    msg.includes('InvalidStateError') ||
    msg.includes('state had changed since it was read from disk')
  )
}

/**
 * Wrap an SQLite client so every async operation is queued on a single
 * promise chain. expo-sqlite's web implementation uses a worker backed by
 * the Origin Private File System; concurrent access from the sync engine,
 * repository writes and React re-renders can corrupt the VFS state and
 * throw "Invalid VFS state". Serialising operations removes the race.
 *
 * The proxy also recursively wraps objects returned from async methods
 * (e.g. prepared statements), and tags wrapped objects so they are not
 * wrapped twice.
 */
const OPERATION_TIMEOUT_MS = 30000

function withTimeout<T>(promise: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`SQLite operation timed out after ${OPERATION_TIMEOUT_MS}ms`))
    }, OPERATION_TIMEOUT_MS)

    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (err) => {
        clearTimeout(timer)
        reject(err)
      },
    )
  })
}

/**
 * Return true when `value` looks like an expo-sqlite object whose methods
 * must be serialised (database or statement). Avoid wrapping plain result
 * rows and arrays, which only slows things down and risks breaking code that
 * inspects return values.
 */
function isSqliteObject(value: object): boolean {
  const keys = Object.getOwnPropertyNames(Object.getPrototypeOf(value))
  return (
    keys.includes('runAsync') ||
    keys.includes('getAllAsync') ||
    keys.includes('getFirstAsync') ||
    keys.includes('prepareAsync') ||
    keys.includes('execAsync') ||
    keys.includes('finalizeAsync') ||
    keys.includes('executeForRawResultAsync') ||
    keys.includes('closeAsync')
  )
}

function createQueuedClient<T extends object>(target: T): T {
  let tail: Promise<unknown> = Promise.resolve()

  const wrap = (value: unknown): unknown => {
    if (value && typeof value === 'object' && isSqliteObject(value)) {
      try {
        if (Object.isExtensible(value)) {
          Object.defineProperty(value, '__queued', {
            value: true,
            configurable: true,
            enumerable: false,
          })
        }
      } catch {
        // Ignore objects that cannot be extended (rare).
      }
      return createQueuedClient(value)
    }
    return value
  }

  return new Proxy(target, {
    get(obj, prop) {
      const value = (obj as Record<string, unknown>)[prop as string]
      if (typeof value !== 'function') return value

      return function (this: unknown, ...args: unknown[]) {
        const promise = tail.then(async () => {
          const call = (value as (...args: unknown[]) => unknown).apply(target, args) as Promise<unknown>
          const result = await withTimeout(call)
          return wrap(result)
        })
        tail = promise.catch(() => {})
        return promise
      }
    },
  }) as T
}

async function runMigrations(sqlite: ExpoSQLite.SQLiteDatabase) {
  const targetVersion = migrationConfig.journal.entries.length
  const currentVersion = Number((await sqlite.getFirstAsync<{ user_version: number }>('PRAGMA user_version'))?.user_version ?? 0)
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
        await sqlite.execAsync(stmt)
      } catch (e) {
        const msg = (e as Error)?.message ?? String(e)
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

  await sqlite.execAsync(`PRAGMA user_version = ${targetVersion}`)

  // Keep the web bootstrap safe when the generated migration bundle predates
  // a newly added local-first table. This is idempotent and also covers the
  // in-memory web database, which is rebuilt on every page load.
  await sqlite.execAsync(`CREATE TABLE IF NOT EXISTS "finance_loan_balance_adjustments" (
    "id" text PRIMARY KEY NOT NULL,
    "user_id" text NOT NULL,
    "loan_id" text NOT NULL,
    "day_key" text NOT NULL,
    "bank_balance" real NOT NULL,
    "reason" text,
    "created_at" integer NOT NULL,
    "updated_at" integer NOT NULL,
    "synced_at" integer,
    "convex_id" text
  )`)
  await sqlite.execAsync(`CREATE TABLE IF NOT EXISTS "finance_wealth_allocations" (
    "id" text PRIMARY KEY NOT NULL,
    "user_id" text NOT NULL,
    "transaction_id" text NOT NULL,
    "pillar" text NOT NULL,
    "purpose" text NOT NULL,
    "amount" real NOT NULL,
    "goal_id" text,
    "asset_id" text,
    "order" integer NOT NULL,
    "created_at" integer NOT NULL,
    "updated_at" integer NOT NULL,
    "synced_at" integer,
    "convex_id" text
  )`)
  await sqlite.execAsync(`CREATE TABLE IF NOT EXISTS "finance_investment_groups" (
    "id" text PRIMARY KEY NOT NULL,
    "user_id" text NOT NULL,
    "name" text NOT NULL,
    "parent_group_id" text,
    "is_active" integer NOT NULL,
    "created_at" integer NOT NULL,
    "updated_at" integer NOT NULL,
    "synced_at" integer,
    "convex_id" text
  )`)
  await sqlite.execAsync(`CREATE TABLE IF NOT EXISTS "finance_investment_assets" (
    "id" text PRIMARY KEY NOT NULL,
    "user_id" text NOT NULL,
    "name" text NOT NULL,
    "asset_type" text NOT NULL,
    "symbol" text,
    "provider" text,
    "parent_group_id" text,
    "is_active" integer NOT NULL,
    "created_at" integer NOT NULL,
    "updated_at" integer NOT NULL,
    "synced_at" integer,
    "convex_id" text
  )`)
  await sqlite.execAsync(`CREATE TABLE IF NOT EXISTS "sync_logs" (
    "id" text PRIMARY KEY NOT NULL,
    "cycle_id" text NOT NULL,
    "ts" integer NOT NULL,
    "level" text NOT NULL,
    "event" text NOT NULL,
    "trigger" text,
    "table_name" text,
    "record_id" text,
    "data" text,
    "client_id" text NOT NULL,
    "app_version" text
  )`)
  await sqlite.execAsync(`CREATE INDEX IF NOT EXISTS "sync_logs_ts_idx" ON "sync_logs" ("ts")`)
  await sqlite.execAsync(`CREATE INDEX IF NOT EXISTS "sync_logs_cycle_id_idx" ON "sync_logs" ("cycle_id")`)
  await sqlite.execAsync(`CREATE INDEX IF NOT EXISTS "sync_logs_level_ts_idx" ON "sync_logs" ("level","ts")`)
}

async function resetDbConnection() {
  try {
    await _sqlite?.closeAsync?.()
  } catch (e) {
    // Ignore cleanup errors.
  }
  _sqlite = null
  _db = null
  _migrated = false
  _openPromise = null
  _migrationPromise = null
}

function hasOpfsSupport(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.storage?.getDirectory === 'function'
}

async function openPersistentClient(): Promise<ExpoSQLite.SQLiteDatabase> {
  const raw = await ExpoSQLite.openDatabaseAsync(WEB_DB_NAME)
  return createQueuedClient(raw)
}

async function openMemoryClient(): Promise<ExpoSQLite.SQLiteDatabase> {
  const raw = await ExpoSQLite.openDatabaseAsync(':memory:')
  return createQueuedClient(raw)
}

async function hasHealthySchema(sqlite: ExpoSQLite.SQLiteDatabase): Promise<boolean> {
  const row = await sqlite.getFirstAsync<{ quick_check: string }>('PRAGMA quick_check(1)')
  return row?.quick_check?.toLowerCase() === 'ok'
}

async function openDbWithRetry(): Promise<ExpoSQLite.SQLiteDatabase> {
  const { db, mode } = await openWebDb<ExpoSQLite.SQLiteDatabase>({
    hasOpfs: hasOpfsSupport,
    openPersistent: openPersistentClient,
    openMemory: openMemoryClient,
    close: async (sqlite) => {
      await sqlite.closeAsync()
    },
    deletePersistent: () => ExpoSQLite.deleteDatabaseAsync(WEB_DB_NAME),
    isIntegrityOk: hasHealthySchema,
    warn: (message, error) => {
      if (error === undefined) console.warn(`[db] ${message}`)
      else console.warn(`[db] ${message}`, error)
    },
  })

  if (_mode !== mode) {
    _mode = mode
    console.info(`[db] web SQLite mode: ${mode}`)
  }

  return db
}

export function getWebDbMode(): WebDbMode | null {
  return _mode
}

async function ensureOpen() {
  if (_sqlite) return { sqlite: _sqlite, db: _db! }

  // Multiple local-first reads start at the same time during web bootstrap.
  // Keep the in-flight open shared: the browser permits only one access
  // handle for a file, and expo-sqlite maps the persistent database (and the
  // AccessHandlePoolVFS it always initializes) to OPFS.
  if (!_openPromise) {
    _openPromise = openDbWithRetry().catch((error) => {
      _openPromise = null
      throw error
    })
  }

  _sqlite = await _openPromise
  _db = drizzle(_sqlite, { schema })
  return { sqlite: _sqlite, db: _db! }
}

/**
 * Shared migration gate.
 *
 * `getWaSqliteDb()` awaits migrations before handing out a drizzle handle, so
 * every repository is safe. The raw handle previously did not, which meant a
 * consumer using it could run SQL against an unmigrated database and surface
 * SQLite's own "no such table" text to the user. Both entry points now wait on
 * the same promise.
 */
async function awaitMigrations(sqlite: ExpoSQLite.SQLiteDatabase): Promise<void> {
  if (_migrated) return;

  // Start migrations if nobody has. The two entry points can race: a second
  // caller arriving while migrations are still running must await the promise
  // that already exists, not skip past it.
  if (!_migrationPromise) {
    _migrationPromise = runMigrations(sqlite).catch((err) => {
      _migrationPromise = null
      _migrated = false
      throw err
    })
  }

  try {
    await _migrationPromise
    _migrated = true
  } catch (err) {
    if (isVfsError(err)) {
      console.warn('[db] VFS error during migrations; resetting web DB connection')
      await resetDbConnection()
    }
    throw err
  }
}

export async function getWaSqliteDb() {
  const { sqlite, db } = await ensureOpen()
  await awaitMigrations(sqlite)
  return db
}

export async function getWaSqliteNative() {
  const { sqlite } = await ensureOpen()
  await awaitMigrations(sqlite)
  return sqlite
}
