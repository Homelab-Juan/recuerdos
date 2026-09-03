import { Platform } from 'react-native'
import { measurePerformance } from '@/lib/performance/diagnostics'

type RepositoryDb = ReturnType<typeof import('drizzle-orm/expo-sqlite').drizzle>

// Hide incompatible native/web Drizzle overloads from repository code.
export async function getDb(): Promise<RepositoryDb> {
  return measurePerformance(`sqlite.open.${Platform.OS}`, async () => {
    if (Platform.OS === 'web') {
      const { getWaSqliteDb } = await import('./drivers/wa-sqlite')
      return getWaSqliteDb() as unknown as RepositoryDb
    } else {
      const { getExpoSqliteDb } = await import('./drivers/expo-sqlite')
      return getExpoSqliteDb()
    }
  })
}

export async function getRawDb() {
  if (Platform.OS === 'web') {
    const { getWaSqliteNative } = await import('./drivers/wa-sqlite')
    return getWaSqliteNative()
  } else {
    const { getExpoSqliteNative } = await import('./drivers/expo-sqlite')
    return getExpoSqliteNative()
  }
}
