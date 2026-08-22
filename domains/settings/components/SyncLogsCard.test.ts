import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

describe('SyncLogsCard cycleId filter', () => {
  const src = readFileSync('domains/settings/components/SyncLogsCard.tsx', 'utf-8')
  it('renders an Input bound to a cycleId state', () => {
    expect(src).toMatch(/useState\(''\)/)
    expect(src).toMatch(/cycleId/)
    expect(src).toMatch(/sync_logs_filter_cycle_id_label/)
    expect(src).toMatch(/sync_logs_filter_cycle_id_placeholder/)
    expect(src).toMatch(/autoCapitalize="none"/)
    expect(src).toMatch(/autoCorrect=\{false\}/)
  })
  it('passes trimmed cycleId into exportLogs, omitting it when empty', () => {
    expect(src).toMatch(/cycleId: cycleId\.trim\(\) \|\| undefined/)
    expect(src).toMatch(/exportLogs\(\{/)
  })
})