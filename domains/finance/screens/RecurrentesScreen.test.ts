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

describe('Recurrentes screen: LA3 mobile summary finish (audit §6.2, proposal §6.5)', () => {
  it('hides the CategoriesStoresBar on the mobile summary (full content and desktop keep it)', () => {
    expect(SOURCE).toContain('{(!isSummary || showFull) ? (')
    expect(SOURCE).toContain('<CategoriesStoresBar />')
  })

  it('taps an entity row to open the full list (no dead +/− toggle)', () => {
    expect(SOURCE).not.toContain('expandedGroups')
    expect(SOURCE).not.toContain("expandedGroups[group.key]")
    expect(SOURCE).toContain('onPress={() => setShowFull(true)}')
    expect(SOURCE).toContain('{group.count > 1 ? <Badge label={`×${group.count}`} tone="neutral" /> : null}')
  })

  it('offers the "Ver año" link opening the PREVISIÓN ANUAL grid on mobile', () => {
    expect(SOURCE).toContain("t('finance.view_year')")
    expect(SOURCE).toContain('setShowYearGrid')
    expect(SOURCE).toContain('{showYearGrid ? <RecurringYearGridView')
  })

  it('collapses the AnnualProvisioningCard to a chip that opens the card in a sheet on mobile', () => {
    expect(SOURCE).toContain('showProvisioningSheet')
    expect(SOURCE).toContain('<Sheet')
    expect(SOURCE).toContain('<AnnualProvisioningCard data={annualProvisioning.data} />')
    expect(SOURCE).toContain("label={t('finance.annual_provisioning')}")
  })

  it('offers a "Ver menos" toggle returning to the summary on the mobile full list', () => {
    expect(SOURCE).toContain('{isSummary && showFull ? (')
    expect(SOURCE).toContain("label={t('finance.view_less')}")
    expect(SOURCE).toContain('onPress={() => setShowFull(false)}')
  })
})
