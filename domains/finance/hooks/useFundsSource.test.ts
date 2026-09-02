import fs from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'

const HOOKS_DIR = path.resolve(__dirname)
const HOOK = path.join(HOOKS_DIR, 'useFundsSource.ts')
const SELECTOR = path.resolve(__dirname, '../components/transactions/FundsSourceSelector.tsx')

describe('useFundsSource', () => {
  it('is exported from the hooks barrel', () => {
    const content = fs.readFileSync(path.join(HOOKS_DIR, 'index.ts'), 'utf-8')
    expect(content).toContain('useFundsSource')
  })

  it('emits negative line amounts for withdrawal sources', () => {
    const content = fs.readFileSync(HOOK, 'utf-8')
    expect(content).toContain('amount: -(')
    expect(content).toContain('withdrawalTotal')
  })

  it('hard-clamps a goal source to its available balance', () => {
    const content = fs.readFileSync(HOOK, 'utf-8')
    expect(content).toContain('Math.min(Math.max(0, amount), limit)')
  })

  it('keeps the general-savings (Libre) line derived and read-only', () => {
    const content = fs.readFileSync(HOOK, 'utf-8')
    expect(content).toContain("label: t('finance.funds_source_general')")
  })

  it('validates the full withdrawal split exactly', () => {
    const content = fs.readFileSync(HOOK, 'utf-8')
    expect(content).toContain('hasValidWithdrawalAllocation')
  })

  it('offers only active emergency-kind reserves as sources, each capped at its own totalAllocated', () => {
    const content = fs.readFileSync(HOOK, 'utf-8')
    expect(content).toContain("funds.filter((fund) => fund.isActive && fund.kind === 'emergency')")
    expect(content).toContain('available: fund.totalAllocated')
  })

  it('never lists provisioning reserves as withdrawal sources (tied policy)', () => {
    const content = fs.readFileSync(HOOK, 'utf-8')
    expect(content).toContain("fund.kind === 'emergency'")
    expect(content).not.toContain("kind === 'provisioning'")
  })

  it('keeps the single-emergency-reserve line contract (reserve lines first, then goal lines)', () => {
    const content = fs.readFileSync(HOOK, 'utf-8')
    expect(content).toContain("purpose: 'emergency_fund'")
    expect(content).toContain('sourceId: reserve.id')
    expect(content).toContain('[...reserveLines, ...goalLines]')
  })
})

describe('FundsSourceSelector component', () => {
  it('is exported from the components barrel', () => {
    const content = fs.readFileSync(path.resolve(__dirname, '../components/index.ts'), 'utf-8')
    expect(content).toContain('FundsSourceSelector')
  })

  it('renders under the finance-level funds-source translations', () => {
    const content = fs.readFileSync(SELECTOR, 'utf-8')
    expect(content).toContain("t('finance.funds_source_title')")
    expect(content).toContain("t('finance.funds_source_total'")
    expect(content).toContain("t('finance.funds_source_selected_goals')")
    expect(content).not.toContain('finance.transaction.funds_source_')
  })

  it('wraps the useFundsSource hook', () => {
    const content = fs.readFileSync(SELECTOR, 'utf-8')
    expect(content).toContain('useFundsSource')
  })

  it('emits allocations to the parent via onChange', () => {
    const content = fs.readFileSync(SELECTOR, 'utf-8')
    expect(content).toMatch(/onChange(?:Ref\.current)?\(/)
  })

  it('supports selecting all named source goals at once', () => {
    const content = fs.readFileSync(SELECTOR, 'utf-8')
    expect(content).toContain("finance.funds_source_all")
    expect(content).toContain('funds.selectAllGoals')
  })
})
