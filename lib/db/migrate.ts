import { Platform } from 'react-native'
import { markPerformanceOnce, measurePerformanceOnce } from '@/lib/performance/diagnostics'

let dbInitialized = false

/**
 * Open the database and let the Drizzle driver own migrations.
 *
 * The old bootstrap duplicated the complete schema with a large sequence of
 * synchronous CREATE/ALTER statements before Drizzle did the same work again.
 * Keeping one migration owner makes first boot materially cheaper and avoids
 * dropping the sync queue during every native launch.
 */
export async function initializeDatabase(): Promise<void> {
  if (dbInitialized || Platform.OS === 'web') return

  // Yield once so opening/migrating SQLite cannot monopolize the JS thread
  // before React paints the already-available shell.
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
  const { getExpoSqliteDb } = await import('./drivers/expo-sqlite')
  getExpoSqliteDb()
  dbInitialized = true
  markPerformanceOnce('startup.db-ready')
  measurePerformanceOnce('startup.root-to-db', 'startup.root-mounted', 'startup.db-ready')
}
