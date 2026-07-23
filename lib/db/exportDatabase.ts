import { getRawDb } from './driver'

const INTERNAL_TABLE_PREFIXES = ['sqlite_', 'drizzle_', 'android_metadata']

function isUserTable(name: string): boolean {
  return !INTERNAL_TABLE_PREFIXES.some((prefix) => name.startsWith(prefix))
}

export async function exportDatabaseToJson(): Promise<Record<string, unknown[]>> {
  const sqlite = await getRawDb()
  const tables = (await sqlite.getAllAsync('SELECT name FROM sqlite_master WHERE type = ?', [
    'table',
  ])) as Array<{ name: string }>

  const result: Record<string, unknown[]> = {}
  for (const { name } of tables.filter((t) => isUserTable(t.name))) {
    try {
      const rows = (await sqlite.getAllAsync(`SELECT * FROM "${name}"`)) as unknown[]
      result[name] = rows
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error(`[exportDatabase] failed to dump table ${name}:`, err)
      result[name] = []
    }
  }
  return result
}

export async function exportDatabaseToString(): Promise<string> {
  const data = await exportDatabaseToJson()
  return JSON.stringify(data, null, 2)
}
