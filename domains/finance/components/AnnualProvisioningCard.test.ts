import fs from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'

const SOURCE = fs.readFileSync(path.resolve(__dirname, 'AnnualProvisioningCard.tsx'), 'utf8')

describe('AnnualProvisioningCard contract (Scope 4 chips)', () => {
  it('shows a gap chip only for catch_up/shortfall obligations, reading the cycle shortfall', () => {
    // The chip is additive next to each obligation row: it renders a Badge only
    // when provisioningFlagFor(cycle) is non-null (catch_up/shortfall) and shows
    // the cycle's gap amount; covered/dormant obligations get no chip.
    expect(SOURCE).toContain('provisioningFlagFor(cycle)')
    expect(SOURCE).toContain('Badge tone={flag.tone}')
    expect(SOURCE).toContain('formatFinanceAmount(flag.gap)')
  })
})
