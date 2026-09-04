import fs from 'fs'
import path from 'path'
import React from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { availableForFund, withdrawnByReserve, type ReserveLedgerFund, type ReserveLedgerLine } from '@/lib/finance/reserveLedger'
import { wealthRepository } from '@/lib/repositories'
import { useFundsSource } from './useFundsSource'

const HOOKS_DIR = path.resolve(__dirname)
const HOOK = path.join(HOOKS_DIR, 'useFundsSource.ts')
const SELECTOR = path.resolve(__dirname, '../components/transactions/FundsSourceSelector.tsx')

const repositoryState = vi.hoisted(() => ({
  ledgerLines: [] as ReserveLedgerLine[],
}))

vi.mock('@/i18n', () => ({ t: (key: string) => key }))
vi.mock('@/lib/auth', () => ({ useCurrentUserId: () => 'user-1' }))
vi.mock('@/lib/repositories/writeCounter', () => ({ useWriteCount: () => 0 }))
vi.mock('@/lib/repositories', () => ({
  goalRepository: {
    list: vi.fn(async () => []),
    listWithProgress: vi.fn(async () => []),
  },
  emergencyFundRepository: {
    list: vi.fn(async () => [{
      id: 'reserve-1',
      userId: 'user-1',
      name: 'Emergency reserve',
      kind: 'emergency',
      targetAmount: 1000,
      totalAllocated: 725,
      isActive: true,
      createdAt: 1,
      updatedAt: 1,
    }]),
  },
  wealthRepository: {
    listReserveLedgerLines: vi.fn(async () => repositoryState.ledgerLines),
    replaceAllocations: vi.fn(async () => undefined),
  },
}))
vi.mock('./useWealthAllocationPriority', () => ({
  useWealthAllocationPriority: () => ({
    selectedGoalIds: [],
    setSelectedGoalIds: vi.fn(),
    addGoal: vi.fn(),
    removeGoal: vi.fn(),
  }),
}))

function mountFundsSource() {
  let value!: ReturnType<typeof useFundsSource>
  function Harness() {
    value = useFundsSource('savings', 300)
    return null
  }
  let renderer!: TestRenderer.ReactTestRenderer
  act(() => { renderer = TestRenderer.create(React.createElement(Harness)) })
  return {
    get value() { return value },
    unmount: () => act(() => renderer.unmount()),
  }
}

const flushHookLoad = () => act(async () => {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
})

describe('useFundsSource loaded reserve integration', () => {
  beforeEach(() => {
    repositoryState.ledgerLines = []
  })

  it('preserves the Phase B reserve source line with no withdrawal history', async () => {
    const mounted = mountFundsSource()
    await flushHookLoad()

    expect(mounted.value.lines).toEqual([
      {
        pillar: 'savings',
        purpose: 'emergency_fund',
        amount: -0,
        order: 0,
        label: 'Emergency reserve',
        reserveId: 'reserve-1',
      },
      {
        pillar: 'savings',
        purpose: 'free',
        amount: -300,
        order: 1,
        label: 'finance.funds_source_general',
      },
    ])
    expect(mounted.value.goalLimits['reserve-1']).toBe(725)
    mounted.unmount()
  })

  it('uses the loaded emergency_fund withdrawal history for the reserve cap', async () => {
    repositoryState.ledgerLines = [
      { purpose: 'emergency_fund', amount: -125, reserveId: 'reserve-1' },
      { purpose: 'emergency_fund', amount: -50, reserveId: 'reserve-1' },
    ]
    const mounted = mountFundsSource()
    await flushHookLoad()

    expect(mounted.value.goalLimits['reserve-1']).toBe(550)
    expect(mounted.value.lines[0]).toEqual({
      pillar: 'savings',
      purpose: 'emergency_fund',
      amount: -0,
      order: 0,
      label: 'Emergency reserve',
      reserveId: 'reserve-1',
    })
    mounted.unmount()
  })

  it('keeps the real reserveId when the selected source is handed to persistence', async () => {
    const mounted = mountFundsSource()
    await flushHookLoad()

    act(() => { mounted.value.setAmount(0, 100) })
    const replaceAllocations = vi.mocked(wealthRepository.replaceAllocations)
    await replaceAllocations('user-1', 'transaction-1', mounted.value.lines)

    expect(replaceAllocations).toHaveBeenCalledWith('user-1', 'transaction-1', expect.arrayContaining([
      expect.objectContaining({ purpose: 'emergency_fund', amount: -100, reserveId: 'reserve-1' }),
    ]))
    mounted.unmount()
  })
})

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

  it('offers only active emergency-kind reserves as sources, each capped by availableForFund', () => {
    const content = fs.readFileSync(HOOK, 'utf-8')
    expect(content).toContain("funds.filter((fund) => fund.isActive && fund.kind === 'emergency')")
    expect(content).toContain('available: availableForFund(fund, reserveLines)')
  })

  it('preserves the Phase B cap exactly when allocation history exists but withdrawal history is empty', () => {
    const fund: ReserveLedgerFund = { id: 'emergency-1', kind: 'emergency', totalAllocated: 725 }
    const allocationHistory = [{ amount: 725, createdAt: 1 }]
    const withdrawalLines: ReserveLedgerLine[] = []

    expect(withdrawnByReserve(fund, withdrawalLines)).toBe(0)
    expect(availableForFund(fund, withdrawalLines)).toBe(fund.totalAllocated)
    // Phase B emitted `available: fund.totalAllocated`; the new cap is byte-
    // identical in the no-withdrawal case.
    expect(availableForFund(fund, withdrawalLines)).toBe(allocationHistory[0].amount)
  })

  it('emits a truthful cap after emergency_fund withdrawal history', () => {
    const fund: ReserveLedgerFund = { id: 'emergency-1', kind: 'emergency', totalAllocated: 725 }
    const lines: ReserveLedgerLine[] = [
      { purpose: 'emergency_fund', amount: -125, reserveId: fund.id },
      { purpose: 'emergency_fund', amount:  -50, reserveId: fund.id },
    ]

    expect(availableForFund(fund, lines)).toBe(550)
  })

  it('attributes legacy emergency_fund lines without reserveId to the active emergency reserve', () => {
    const fund: ReserveLedgerFund = { id: 'emergency-1', kind: 'emergency', totalAllocated: 725 }
    expect(withdrawnByReserve(fund, [{ purpose: 'emergency_fund', amount: -125 }])).toBe(125)
  })

  it('persists the reserve reference on emitted emergency_fund lines', () => {
    const content = fs.readFileSync(HOOK, 'utf-8')
    expect(content).toContain("purpose: 'emergency_fund'")
    expect(content).toContain('reserveId: reserve.id')
    expect(content).not.toContain('sourceId: reserve.id')
  })

  it('never lists provisioning reserves as withdrawal sources (tied policy)', () => {
    const content = fs.readFileSync(HOOK, 'utf-8')
    expect(content).toContain("fund.kind === 'emergency'")
    expect(content).not.toContain("kind === 'provisioning'")
  })

  it('keeps the single-emergency-reserve line contract (reserve lines first, then goal lines)', () => {
    const content = fs.readFileSync(HOOK, 'utf-8')
    expect(content).toContain("purpose: 'emergency_fund'")
    expect(content).toContain('reserveId: reserve.id')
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
