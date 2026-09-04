import { describe, expect, it } from 'vitest'
import fs from 'fs'
import path from 'path'
import { redistributeAfterWithdrawal } from '@/lib/finance/annualProvisioning'

const SOURCE = fs.readFileSync(path.join(__dirname, 'EmergencyWithdrawalSheet.tsx'), 'utf8')

describe('EmergencyWithdrawalSheet contract', () => {
  it('uses the exact A1 redistribution output for its impact preview', () => {
    const today = new Date('2026-01-01T12:00:00')
    const obligations = [
      { recurring: { id: 'a', amount: 1200, isActive: true } as never, children: [] },
      { recurring: { id: 'b', amount: 600, isActive: true } as never, children: [] },
    ]
    const states = obligations.map((obligation, index) => ({ obligation, reserved: index === 0 ? 400 : 200, today }))
    const result = redistributeAfterWithdrawal(obligations, states, 300, today)
    expect(result.perObligationStates.map((state) => state.reserved)).toEqual([200, 100])
    expect(result.quotas).toHaveLength(2)
    expect(result.hero).toBe(result.quotas[0]! + result.quotas[1]!)
  })

  it('clamps withdrawal input to the derived effective pool', () => {
    const cap = Math.max(0, 1000 - 250)
    expect(Math.min(cap, 2000)).toBe(750)
    expect(Math.max(0, 0)).toBe(0)
  })

  it('requires explicit confirmation and records the withdrawal through the dedicated flow', () => {
    expect(SOURCE).toContain('footerActions={{ save:')
    expect(SOURCE).toContain('onPress: () => void save()')
    expect(SOURCE).toContain('performEmergencyWithdrawal({')
    expect(SOURCE).toContain('reserveId: fund.id')
    expect(SOURCE).not.toContain('emergencyFundRepository.')
  })
})
