import { describe, expect, it } from 'vitest'
import path from 'path'
import fs from 'fs'
import { getTableConfig } from 'drizzle-orm/sqlite-core'
import { syncLogs } from './sync'

const PROJECT_ROOT = path.resolve(__dirname, '..', '..', '..')

const INDEX_NAMES = ['sync_logs_ts_idx', 'sync_logs_cycle_id_idx', 'sync_logs_level_ts_idx']

describe('sync_logs Drizzle schema', () => {
  it('defines the sync_logs table', () => {
    expect(getTableConfig(syncLogs).name).toBe('sync_logs')
  })

  it('defines the three sync_logs indexes', () => {
    const names = getTableConfig(syncLogs).indexes.map((i) => i.config.name)
    for (const indexName of INDEX_NAMES) {
      expect(names).toContain(indexName)
    }
  })
})

describe('sync_logs native migration (lib/db/migrate.ts)', () => {
  const ddl = fs.readFileSync(path.join(PROJECT_ROOT, 'lib/db/migrate.ts'), 'utf-8')

  it('creates the sync_logs table', () => {
    expect(ddl).toContain('CREATE TABLE IF NOT EXISTS "sync_logs"')
  })

  it('creates all three sync_logs indexes', () => {
    for (const indexName of INDEX_NAMES) {
      expect(ddl).toContain(`CREATE INDEX IF NOT EXISTS "${indexName}"`)
    }
  })
})

describe('sync_logs web migration (lib/db/drivers/wa-sqlite.ts)', () => {
  const ddl = fs.readFileSync(path.join(PROJECT_ROOT, 'lib/db/drivers/wa-sqlite.ts'), 'utf-8')

  it('creates the sync_logs table', () => {
    expect(ddl).toContain('CREATE TABLE IF NOT EXISTS "sync_logs"')
  })

  it('creates all three sync_logs indexes', () => {
    for (const indexName of INDEX_NAMES) {
      expect(ddl).toContain(`CREATE INDEX IF NOT EXISTS "${indexName}"`)
    }
  })
})