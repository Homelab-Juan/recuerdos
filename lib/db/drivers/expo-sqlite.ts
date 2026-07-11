import * as ExpoSQLite from 'expo-sqlite'
import { drizzle } from 'drizzle-orm/expo-sqlite'
import * as schema from '../schema'

let _db: ReturnType<typeof drizzle> | null = null

export function getExpoSqliteDb() {
  if (!_db) {
    const sqlite = ExpoSQLite.openDatabaseSync('bitacora.db')
    _db = drizzle(sqlite, { schema })
  }
  return _db
}
