import { t } from '@/i18n'
import { useCurrentUserId } from '@/lib/auth'
import { emergencyFundRepository, wealthRepository, transactionRepository } from '@/lib/repositories'
import { useWriteCount } from '@/lib/repositories/writeCounter'
import { queryRuntime, useQueryRuntime, type QueryPrewarmJob } from '@/lib/queryRuntime'
import { useSwipeableTab } from '@/shared/ui/components'
import { useEffect, useRef } from 'react'

import type { EmergencyFundAccountBalance } from '@/lib/types/finance'
import { GENERAL_SAVINGS_GOAL_ID, type GoalProgress } from './wealthGoalShared'

export const WEALTH_SAVINGS_SCOPES = ['finance_accounts', 'finance_wealth_allocations', 'finance_emergency_fund_allocations', 'finance_transactions', 'share_grants'] as const

export type WealthSavingsRead = {
  savingsAccounts: EmergencyFundAccountBalance[]
  availableSavingsAccounts: EmergencyFundAccountBalance[]
  savingsAccountsTotal: number
  generalGoal: GoalProgress
}

function generalSavingsGoal(current: number): GoalProgress {
  return {
    goal: {
      id: GENERAL_SAVINGS_GOAL_ID,
      userId: '' as never,
      name: t('wealth.general_savings'),
      pillar: 'savings',
      purpose: 'goal',
      targetAmount: Math.max(1, current),
      startDayKey: '1970-01-01',
      isActive: true,
      createdAt: 0,
      updatedAt: 0,
    },
    current,
    remaining: 0,
    percent: 100,
    plannedMonthly: 0,
    monthsLeft: 0,
  }
}

const EMPTY_SAVINGS_READ: WealthSavingsRead = {
  savingsAccounts: [],
  availableSavingsAccounts: [],
  savingsAccountsTotal: 0,
  generalGoal: generalSavingsGoal(0),
}

/**
 * Per-entity read: savings account balances + the AVAILABLE balance after
 * multi-reserve netting (allocations of EVERY active reserve plus the goal
 * reservations, report risk #1 — two reserves cannot claim the same savings
 * balance) + the general-savings goal (available balance + recorded
 * general contribution transactions). Narrow scope: account, allocation,
 * fund-allocation and transaction writes re-read this entity.
 */
export async function loadWealthSavings(userId: string | null | undefined): Promise<WealthSavingsRead> {
  if (!userId) return EMPTY_SAVINGS_READ

  const [funds, savings, transactions] = await Promise.all([
    emergencyFundRepository.list(userId),
    emergencyFundRepository.getAccountBalances(userId),
    transactionRepository.list(userId, undefined, 1000),
  ])
  const reserves = funds.filter((fund) => fund.isActive)
  const reservesAllocations = await Promise.all(
    reserves.map((reserve) => emergencyFundRepository.listAllocations(userId, reserve.id)),
  )
  const reservedByAccount = await wealthRepository.getGoalReservedByAccount(userId)
  for (const reserveAllocations of reservesAllocations) {
    for (const allocation of reserveAllocations) {
      const accountId = String(allocation.accountId)
      reservedByAccount.set(accountId, (reservedByAccount.get(accountId) ?? 0) + allocation.amount)
    }
  }
  const availableSavingsAccounts = savings.map((account) => ({
    ...account,
    balance: Math.max(0, account.balance - (reservedByAccount.get(String(account.accountId)) ?? 0)),
  }))
  const savingsAccountIds = new Set(savings.map((account) => String(account.accountId)))
  const generalContributionTotal = transactions
    .filter((transaction) => transaction.kind === 'expense' && transaction.source === 'general_savings_contribution' && savingsAccountIds.has(String(transaction.accountId)))
    .reduce((sum, transaction) => sum + Math.max(0, transaction.amount), 0)
  const generalCurrent = availableSavingsAccounts.reduce((sum, account) => sum + account.balance, 0) + generalContributionTotal

  return {
    savingsAccounts: savings,
    availableSavingsAccounts,
    savingsAccountsTotal: savings.reduce((sum, account) => sum + account.balance, 0),
    generalGoal: generalSavingsGoal(generalCurrent),
  }
}

export function useWealthSavings() {
  const userId = useCurrentUserId()
  const { refreshKey } = useSwipeableTab([...WEALTH_SAVINGS_SCOPES])
  const writeCount = useWriteCount([...WEALTH_SAVINGS_SCOPES])
  const key = userId
    ? `user:${userId}:finance.wealth-savings:v1`
    : 'finance.wealth-savings:anonymous:v1'
  const snapshot = useQueryRuntime<WealthSavingsRead>(
    key,
    () => loadWealthSavings(userId),
    { userId: userId ?? undefined, scopes: [...WEALTH_SAVINGS_SCOPES] },
  )
  const previousRefreshKey = useRef(refreshKey)
  const previousWriteCount = useRef(writeCount)
  useEffect(() => {
    if (previousRefreshKey.current !== refreshKey || previousWriteCount.current !== writeCount) {
      queryRuntime.invalidate({ key })
    }
    previousRefreshKey.current = refreshKey
    previousWriteCount.current = writeCount
  }, [key, refreshKey, writeCount])

  return {
    savingsAccounts: snapshot?.data?.savingsAccounts ?? [],
    availableSavingsAccounts: snapshot?.data?.availableSavingsAccounts ?? [],
    savingsAccountsTotal: snapshot?.data?.savingsAccountsTotal ?? 0,
    generalGoal: snapshot?.data?.generalGoal ?? generalSavingsGoal(0),
    isLoading: snapshot?.data === undefined,
    isRefreshing: Boolean(snapshot?.isRefreshing),
  }
}

export function createWealthSavingsPrewarmJob(userId: string): QueryPrewarmJob<WealthSavingsRead> {
  return {
    key: `user:${userId}:finance.wealth-savings:v1`,
    loader: () => loadWealthSavings(userId),
    options: { userId, scopes: [...WEALTH_SAVINGS_SCOPES] },
  }
}
