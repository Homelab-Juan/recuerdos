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

  it('follows the finance domain UI: DataCard rows, section headers, empty states, and formatted amounts', () => {
    expect(SOURCE).toContain('DataCard')
    expect(SOURCE).toContain('formatFinanceAmount')
    expect(SOURCE).toContain('EmptyState')
    expect(SOURCE).toContain('Micro')
    expect(SOURCE).toContain('sectionHeader')
    expect(SOURCE).toContain('PILLAR_COLORS.savings')
    expect(SOURCE).toContain('PILLAR_COLORS.investment')
    expect(SOURCE).toContain('setSelectedGoal({ goal, current, remaining, percent, plannedMonthly, monthsLeft })')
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

  it('replaces the inline deactivate button with a DataCard action', () => {
    expect(SOURCE).not.toContain('wealth.deactivate_asset") variant="secondary"')
    expect(SOURCE).toContain('tone: \'neutral\'')
    expect(SOURCE).toContain('archive')
  })

  it('shows real savings and investment account totals reusing dashboard sources', () => {
    expect(SOURCE).toContain('wealth.total_savings')
    expect(SOURCE).toContain('wealth.total_investments')
    expect(SOURCE).toContain('wealthTotals.savingsAccountsTotal')
    expect(SOURCE).toContain('wealthTotals.investmentAccountsTotal')
    expect(SOURCE).toContain('formatFinanceAmount(wealthTotals.savingsAccountsTotal)')
    expect(SOURCE).toContain('formatFinanceAmount(wealthTotals.investmentAccountsTotal)')
  })

  it('exposes the emergency-fund top-up UI and lifecycle', () => {
    expect(SOURCE).toContain('EmergencyFundTopUpSheet')
    expect(SOURCE).toContain('emergencyFundTopUpVisible')
    expect(SOURCE).toContain('topUpEmergencyFund')
    expect(SOURCE).toContain('deactivateEmergencyFund')
    expect(SOURCE).toContain('savingsAccounts')
    expect(SOURCE).toContain('wealth.emergency_fund_topup_button')
  })

  it('opens account-level emergency-fund allocation details from the card', () => {
    expect(SOURCE).toContain('EmergencyFundDetailSheet')
    expect(SOURCE).toContain('setEmergencyFundDetailVisible(true)')
    expect(SOURCE).toContain('allocations={emergencyFund.allocations}')
    expect(SOURCE).toContain('savingsAccounts={savingsAccounts}')
  })

  it('exposes a contribution action for every savings goal', () => {
    expect(SOURCE).toContain('goal_contribution_button')
    expect(SOURCE).toContain('setGoalContribution({ goal, current, remaining, percent, plannedMonthly, monthsLeft })')
    expect(SOURCE).toContain('GoalContributionSheet')
  })

  it('switches to a goal-exceeded visual state when the fund exceeds its target', () => {
    expect(SOURCE).toContain('fund.totalAllocated > fund.targetAmount')
    expect(SOURCE).toContain('wealth.emergency_fund_goal_exceeded')
  })

  it('hides the emergency-fund create affordance while an active fund exists', () => {
    expect(SOURCE).toContain('disabled={emergencyFund.fund !== null}')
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
})
