import { Platform } from 'react-native'

export async function getDb() {
  if (Platform.OS === 'web') {
    const { getWaSqliteDb } = await import('./drivers/wa-sqlite')
    return getWaSqliteDb()
  } else {
    const { getExpoSqliteDb } = await import('./drivers/expo-sqlite')
    return getExpoSqliteDb()
  }
}
