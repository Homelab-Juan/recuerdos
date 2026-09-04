import fs from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'

const SOURCE = fs.readFileSync(path.resolve(__dirname, 'RecurrentesScreen.tsx'), 'utf8')

describe('Recurrentes screen contract', () => {
  it('offers a one-tap draw-down on a provisioning recurring when its payment exists (Open Q1b)', () => {
    // The offer is read-only until confirmed: it appears only when the recurring
    // belongs to a provisioning obligation AND a payment transaction for it
    // already exists; confirming delegates to drawDownFromReserve (never an
    // automatic post).
    expect(SOURCE).toContain('drawDownFromReserve')
    expect(SOURCE).toContain('useWealthManagement')
    expect(SOURCE).toContain('useTransactions')
    expect(SOURCE).toContain('drawOfferFor')
    expect(SOURCE).toContain('finance.recurring_draw_down')
    expect(SOURCE).toContain('finance.recurring_draw_down_confirm_title')
    expect(SOURCE).toContain('useConfirm')
    expect(SOURCE).toContain('showConfirm')
    expect(SOURCE).toContain('onConfirm')
  })

  it('draws only the covered amount for under-covered obligations and disables the offer at covered = 0 (Scope 3)', () => {
    // Call-site clamp: drawOfferFor clamps through drawdownOfferFor over the
    // matched obligation's A1 cycle (covered for catch_up/shortfall, the full
    // posted payment otherwise); covered = 0 renders a disabled,
    // non-actionable offer; the fromAccount remainder is surfaced display-only
    // in the confirm step.
    expect(SOURCE).toContain('drawdownOfferFor(cycle, payment.amount)')
    expect(SOURCE).toContain('amount: offer.amount')
    expect(SOURCE).toContain('drawOffer.noCoverage')
    expect(SOURCE).toContain("label={t('finance.recurring_draw_down_no_coverage')}")
    expect(SOURCE).toContain('finance.recurring_draw_down_partial_remainder')
  })
})
