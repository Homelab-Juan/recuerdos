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

describe('SyncLogsCard: §6.20 list renditions', () => {
  const src = readFileSync('domains/settings/components/SyncLogsCard.tsx', 'utf-8')

  it('caps the mobile list at the 3 latest cycles with a Ver todo toggle', () => {
    expect(src).toContain('useWideLayout')
    expect(src).toContain('isSummary')
    expect(src).toMatch(/cycles\.slice\(0, 3\)/)
    expect(src).toMatch(/sync_logs_view_all/)
    expect(src).toMatch(/sync_logs_view_less/)
    expect(src).toMatch(/isSummary && cycles\.length > 3/)
  })

  it('scrolls the desktop list in a max-height region with zebra rows via tokens', () => {
    expect(src).toMatch(/maxHeight: 360/)
    expect(src).toMatch(/zebraBackground/)
    expect(src).toMatch(/colors\.cardAlt \?\? colors\.card/)
    expect(src).toMatch(/colors\.card \?\? colors\.cardAlt/)
  })
})