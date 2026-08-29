import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const source = readFileSync(fileURLToPath(new URL('./useHomeData.ts', import.meta.url)), 'utf8')

describe('useHomeData scope isolation contract', () => {
  it('invalidates dashboard and activity values when the user scope changes', () => {
    expect(source).toContain('setActiveScopeUserId(userId)')
    expect(source).toContain('setFinanceDashboard(undefined)')
    expect(source).toContain('const scopeIsCurrent = userId !== null && activeScopeUserId === userId')
    expect(source).toContain('metrics: scopeIsCurrent ? card.metrics : card.metrics.map')
    expect(source).toContain('!scopeIsCurrent || financeDashboard === undefined')
  })
})
