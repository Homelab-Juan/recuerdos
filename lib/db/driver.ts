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

export async function getRawDb() {
  if (Platform.OS === 'web') {
    const { getWaSqliteNative } = await import('./drivers/wa-sqlite')
    return getWaSqliteNative()
  } else {
    const { getExpoSqliteNative } = await import('./drivers/expo-sqlite')
    return getExpoSqliteNative()
  }
}
