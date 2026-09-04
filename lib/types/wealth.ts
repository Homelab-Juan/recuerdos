import type { AccountType } from './finance'
import type { InvestmentAssetId, InvestmentGroupId } from './branded'

export type WealthPillar = 'savings' | 'investment'
export type WealthFlowDirection = 'deposit' | 'withdrawal'
export type WealthImpact = { savings: number; investment: number }
export type SavingsAllocationPurpose = 'fixed' | 'goal' | 'emergency_fund' | 'expense_saving' | 'free' | 'reserve_withdrawal' | 'provisioning_drawdown'
export type InvestmentAllocationPurpose = 'fixed' | 'goal' | 'asset' | 'free'
export type WealthAllocationPurpose = SavingsAllocationPurpose | InvestmentAllocationPurpose

export type WealthAllocationLine = {
  id?: string
  transactionId?: string
  pillar: WealthPillar
  purpose: WealthAllocationPurpose
  amount: number
  goalId?: string
  assetId?: string
  reserveId?: string
  recurringId?: string
  order: number
  /** Row timestamp — the reserve-ledger replay orders events by it (ADR-05). */
  createdAt?: number
}

export type ActiveGoalForAllocation = {
  id: string
  targetAmount: number
  currentAmount: number
  targetDayKey?: string
}

export type AllocationDefaults = {
  pillar: WealthPillar
  fixedRemaining: number
  goals: ActiveGoalForAllocation[]
}

export type AccountBucketPair = { source: AccountType; destination: AccountType }

export type InvestmentAssetType = 'etf' | 'index_fund' | 'stock' | 'bond' | 'cryptocurrency' | 'cash_like' | 'other'

export type InvestmentGroup = {
  id: InvestmentGroupId
  userId: string
  name: string
  parentGroupId?: InvestmentGroupId
  isActive: boolean
  createdAt: number
  updatedAt: number
}

export type InvestmentAsset = {
  id: InvestmentAssetId
  userId: string
  name: string
  assetType: InvestmentAssetType
  symbol?: string
  provider?: string
  parentGroupId?: InvestmentGroupId
  isActive: boolean
  createdAt: number
  updatedAt: number
}
