import fs from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'

const SOURCE = fs.readFileSync(path.resolve(__dirname, 'WealthScreen.tsx'), 'utf8')

describe('Wealth screen contract', () => {
  it('uses domain hooks and dedicated management sections', () => {
    expect(SOURCE).toContain('useWealthManagement')
    expect(SOURCE).toContain('GoalFormModal')
    expect(SOURCE).toContain('GoalDetailSheet')
    expect(SOURCE).toContain('setEditingGoal')
    expect(SOURCE).toContain('wealth.investments')
    expect(SOURCE).toContain('wealth.savings')
  })

  it('follows the finance domain UI: section headers, empty states, and formatted amounts', () => {
    expect(SOURCE).toContain('DataCard')
    expect(SOURCE).toContain('formatFinanceAmount')
    expect(SOURCE).toContain('EmptyState')
    expect(SOURCE).toContain('Micro')
    expect(SOURCE).toContain('sectionHeader')
    expect(SOURCE).toContain('PILLAR_COLORS.investment')
    expect(SOURCE).toContain('formatFinanceAmount(goal.targetAmount)')
    expect(SOURCE).toContain('formatFinanceAmount(current)} / ${formatFinanceAmount(goal.targetAmount)}')
    expect(SOURCE).toContain('isGeneralSavingsGoal')
    expect(SOURCE).toContain('onEdit={() =>')
  })

  it('keeps compact secondary add buttons instead of full-width buttons', () => {
    expect(SOURCE).toContain('variant="secondary"')
    expect(SOURCE).toContain('fullWidth={false}')
  })

  it('no longer references the redundant open-budget button', () => {
    expect(SOURCE).not.toContain('wealth.open_budget')
  })

  it('keeps the archive icon action for asset deactivation (not a secondary button)', () => {
    expect(SOURCE).not.toContain('wealth.deactivate_asset") variant="secondary"')
    expect(SOURCE).toContain('tone="neutral"')
    expect(SOURCE).toContain('<Archive')
  })

  it('shows real savings and investment account totals reusing dashboard sources', () => {
    expect(SOURCE).toContain('wealth.total_savings')
    expect(SOURCE).toContain('wealth.total_investments')
    expect(SOURCE).toContain('wealthTotals.savingsAccountsTotal')
    expect(SOURCE).toContain('wealthTotals.investmentAccountsTotal')
    expect(SOURCE).toContain('formatFinanceAmount(wealthTotals.savingsAccountsTotal)')
    expect(SOURCE).toContain('formatFinanceAmount(wealthTotals.investmentAccountsTotal)')
  })

  it('exposes one top-up + detail sheet per reserve (parameterized to the selected reserve)', () => {
    expect(SOURCE).toContain('EmergencyFundTopUpSheet')
    expect(SOURCE).toContain('EmergencyFundDetailSheet')
    expect(SOURCE).toContain('setTopUpReserve(item.reserve)')
    expect(SOURCE).toContain('setSelectedReserve(item.reserve)')
    expect(SOURCE).toContain('topUpReserve.allocations')
    expect(SOURCE).toContain('selectedReserve.allocations')
    expect(SOURCE).toContain('topUpEmergencyFund')
    expect(SOURCE).toContain('updateEmergencyFund')
    expect(SOURCE).toContain('deactivateEmergencyFund')
    expect(SOURCE).toContain('savingsAccounts={savingsAccounts}')
    expect(SOURCE).toContain('wealth.emergency_fund_topup_button')
  })

  it('opens the per-reserve detail sheet with that reserve allocations', () => {
    expect(SOURCE).toContain('EmergencyFundDetailSheet')
    expect(SOURCE).toContain('fund={selectedReserve.fund}')
    expect(SOURCE).toContain('allocations={selectedReserve.allocations}')
    expect(SOURCE).toContain('savingsAccounts={savingsAccounts}')
  })

  it('exposes a contribution action for every savings goal', () => {
    expect(SOURCE).toContain('goal_contribution_button')
    expect(SOURCE).toContain('setGoalContribution({')
    expect(SOURCE).toContain('GoalContributionSheet')
  })

  it('marks a reserve card as goal-reached (success tone) when funded at or above its target', () => {
    expect(SOURCE).toContain('fund.totalAllocated >= fund.targetAmount && fund.targetAmount > 0')
  })

  it('renders one card per active reserve with the per-kind badge and icon', () => {
    expect(SOURCE).toContain("kind: 'reserve' as const")
    expect(SOURCE).toContain('reserve-${String(item.reserve.fund.id)}')
    expect(SOURCE).toContain('t(`wealth.reserve_kind_${fund.kind}`)')
    expect(SOURCE).toContain('CalendarClock')
    expect(SOURCE).toContain('isProvisioning')
  })

  it('shows the provisioning plan card with the A1 target + pace and a create-reserve CTA', () => {
    expect(SOURCE).toContain("kind: 'provisioningPlan' as const")
    expect(SOURCE).toContain('annualPlan.yearPlan.total')
    expect(SOURCE).toContain("t('wealth.annual_provisioning_total')")
    expect(SOURCE).toContain("t('wealth.annual_provisioning_monthly')")
    expect(SOURCE).toContain("t('wealth.reserve_create_cta')")
    expect(SOURCE).toContain("kind: 'provisioning'")
    expect(SOURCE).toContain('createReserve')
  })

  it('sources the plan card and the reserve card pace from the same heroQuota computation', () => {
    // Both cards route their pace through the one shared provisioningPace
    // helper, whose default-target branch is A1's heroQuota (the same number
    // AnnualProvisioningCard shows) and whose rounded-target branch is
    // quotaForTarget inside the shared pure function — never a second
    // quotaForTarget call site in the screen that could diverge in catch-up
    // states.
    expect(SOURCE).toContain('reservePaceForTarget')
    expect(SOURCE).toContain('annualPlan.heroQuota')
    expect(SOURCE).toContain('provisioningPace(annualPlan.yearPlan.total)')
    expect(SOURCE).toContain('provisioningPace(fund.targetAmount)')
    expect(SOURCE).not.toContain('quotaForTarget(')
  })

  it('hides the goal-form emergency-fund entry while an emergency-kind reserve is active', () => {
    expect(SOURCE).toContain("disabled={reserves.some((reserve) => reserve.fund.kind === 'emergency')}")
  })

  it('splits the screen into Resumen / Configuración SwipeableTabs', () => {
    expect(SOURCE).toContain('SwipeableTabs')
    expect(SOURCE).toContain('SwipeableTabs.Screen')
    expect(SOURCE).toContain('title={t(\'wealth.summary\')}')
    expect(SOURCE).toContain('title={t(\'wealth.configuration\')}')
  })

  it('keeps the savings + investments summary on Resumen', () => {
    expect(SOURCE).toContain('wealth.savings')
    expect(SOURCE).toContain('wealth.investments')
    expect(SOURCE).toContain('wealth.total_savings')
    expect(SOURCE).toContain('wealth.total_investments')
    expect(SOURCE).toContain('wealth.emergency_fund_topup_button')
    expect(SOURCE).toContain('actionLabel={`+ ${t(\'wealth.add_asset\')}`}')
  })

  it('keeps the distribution priority + group management on Configuración', () => {
    expect(SOURCE).toContain('finance.allocation_priority')
    expect(SOURCE).toContain('finance.allocation_selected_goals')
    expect(SOURCE).toContain('label={`+ ${t(\'finance.add_priority_goal\')}`}')
    expect(SOURCE).toContain('label={`+ ${t(\'wealth.add_group\')}`}')
    expect(SOURCE).toContain('childGroups()')
  })

  it('offers a due-date draw-down on the provisioning reserve card, gated on a posted payment (Open Q1a)', () => {
    // The offer is read-only until confirmed: it only appears when a payment
    // transaction for an installment exists, and confirming delegates to
    // drawDownFromReserve (never an automatic post).
    expect(SOURCE).toContain('drawDownFromReserve')
    expect(SOURCE).toContain('useTransactions')
    expect(SOURCE).toContain('findPaymentForRecurring')
    expect(SOURCE).toContain('wealth.reserve_draw_down')
    expect(SOURCE).toContain('wealth.reserve_draw_down_confirm_title')
    expect(SOURCE).toContain('Alert.alert')
  })

  it('draws only the covered amount for under-covered obligations and disables the offer at covered = 0 (Scope 3)', () => {
    // Call-site clamp: the draw amount comes from drawdownOfferFor over the
    // obligation's A1 cycle (covered for catch_up/shortfall, the full posted
    // payment otherwise); covered = 0 renders a disabled, non-actionable
    // offer; the fromAccount remainder is surfaced display-only in confirm.
    expect(SOURCE).toContain('drawdownOfferFor(obligation.cycle, payment.amount)')
    expect(SOURCE).toContain('amount: offer.amount')
    expect(SOURCE).toContain('offer.noCoverage')
    expect(SOURCE).toContain("label={t('wealth.reserve_draw_down_no_coverage')}")
    expect(SOURCE).toContain('wealth.reserve_draw_down_partial_remainder')
  })

  it('flags under-covered obligations with a gap chip and a one-tap top-up that prefills the exact shortfall (Scope 4)', () => {
    // The chip + top-up are additive on the reserve card's next-due list, on top
    // of the Scope 2/3 draw-down offer: a flagged obligation (catch_up/shortfall)
    // shows its gap chip and a top-up button that opens the existing top-up
    // sheet pre-filled with the exact shortfall.
    expect(SOURCE).toContain('provisioningFlagFor(obligation.cycle)')
    expect(SOURCE).toContain('Badge tone={flag.tone} label={formatFinanceAmount(flag.gap)}')
    expect(SOURCE).toContain("label={t('wealth.reserve_top_up')}")
    expect(SOURCE).toContain('setTopUpPrefill(flag.gap)')
    expect(SOURCE).toContain('prefillAmount={topUpPrefill}')
  })

  it('renders the DA2 mobile summary (totals, top-2 savings cards, investments line, Ver todo)', () => {
    expect(SOURCE).toContain('useWideLayout')
    expect(SOURCE).toContain('isSummary')
    expect(SOURCE).toContain('savingsTotalsCard')
    expect(SOURCE).toContain('summaryTopTwo')
    expect(SOURCE).toContain('renderSummarySavingsItem')
    expect(SOURCE).toContain('openSavingsItem')
    expect(SOURCE).toContain("t('wealth.investment_summary_line'")
    expect(SOURCE).toContain("t('finance.view_all')")
    expect(SOURCE).toContain("t('finance.view_less')")
  })

  it('renders the DA2 desktop rendition (55/45 two-column full detail)', () => {
    expect(SOURCE).toContain('isDesktop')
    expect(SOURCE).toContain('desktopColumns')
    expect(SOURCE).toContain('desktopMain')
    expect(SOURCE).toContain('desktopRail')
    expect(SOURCE).toContain('flex: 55')
    expect(SOURCE).toContain('flex: 45')
  })
})
