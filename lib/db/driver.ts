import { Platform } from 'react-native'
import { measurePerformance } from '@/lib/performance/diagnostics'

export async function getDb() {
  return measurePerformance(`sqlite.open.${Platform.OS}`, async () => {
    if (Platform.OS === 'web') {
      const { getWaSqliteDb } = await import('./drivers/wa-sqlite')
      return getWaSqliteDb()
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
