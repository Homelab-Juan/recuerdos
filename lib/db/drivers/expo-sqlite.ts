import * as ExpoSQLite from 'expo-sqlite'
import { drizzle } from 'drizzle-orm/expo-sqlite'
import * as schema from '../schema'

let _sqlite: ExpoSQLite.SQLiteDatabase | null = null
let _db: ReturnType<typeof drizzle> | null = null

function ensureOpen() {
  if (!_sqlite) {
    _sqlite = ExpoSQLite.openDatabaseSync('bitacora.db')
    _db = drizzle(_sqlite, { schema })
  }
  return { sqlite: _sqlite, db: _db! }
}

export function getExpoSqliteDb() {
  return ensureOpen().db
}

export function getExpoSqliteNative() {
  return ensureOpen().sqlite
}
