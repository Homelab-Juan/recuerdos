import type { AccountType } from './finance'

export type WealthPillar = 'savings' | 'investment'
export type WealthImpact = { savings: number; investment: number }
export type SavingsAllocationPurpose = 'fixed' | 'goal' | 'free'
export type InvestmentAllocationPurpose = 'fixed' | 'goal' | 'asset' | 'free'
export type WealthAllocationPurpose = SavingsAllocationPurpose | InvestmentAllocationPurpose

export type WealthAllocationLine = {
  id?: string
  pillar: WealthPillar
  purpose: WealthAllocationPurpose
  amount: number
  goalId?: string
  assetId?: string
  order: number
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
