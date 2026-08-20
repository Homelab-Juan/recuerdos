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
    expect(SOURCE).toContain('onPress={() => setSelectedGoal')
    expect(SOURCE).toContain('plannedMonthly')
    expect(SOURCE).toContain('wealth.goal_monthly_contribution')
    expect(SOURCE).toContain('wealth.goal_pace')
    expect(SOURCE).toContain('wealth.goal_deadline')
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
})
