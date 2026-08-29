import { describe, expect, it } from 'vitest'
import { aggregateEmergencyFundAllocations } from './emergencyFundAllocations'

describe('aggregateEmergencyFundAllocations', () => {
  it('combines multiple allocations from the same account', () => {
    const result = aggregateEmergencyFundAllocations([
      { id: 'allocation-1' as never, userId: 'user-1' as never, emergencyFundId: 'fund-1' as never, accountId: 'account-1' as never, amount: 125, createdAt: 1, updatedAt: 1 },
      { id: 'allocation-2' as never, userId: 'user-1' as never, emergencyFundId: 'fund-1' as never, accountId: 'account-1' as never, amount: 75, createdAt: 2, updatedAt: 2 },
      { id: 'allocation-3' as never, userId: 'user-1' as never, emergencyFundId: 'fund-1' as never, accountId: 'account-2' as never, amount: 50, createdAt: 3, updatedAt: 3 },
    ], [
      { accountId: 'account-1' as never, name: 'Cuenta principal', balance: 900, isShared: false },
      { accountId: 'account-2' as never, name: 'Cuenta conjunta', balance: 500, isShared: true },
    ])

    expect(result).toEqual([
      { accountId: 'account-1', name: 'Cuenta principal', amount: 200 },
      { accountId: 'account-2', name: 'Cuenta conjunta', amount: 50 },
    ])
  })

  it('falls back to the account ID when a visible account no longer exists', () => {
    expect(aggregateEmergencyFundAllocations([
      { id: 'allocation-1' as never, userId: 'user-1' as never, emergencyFundId: 'fund-1' as never, accountId: 'deleted-account' as never, amount: 80, createdAt: 1, updatedAt: 1 },
    ], [])).toEqual([{ accountId: 'deleted-account', name: 'deleted-account', amount: 80 }])
  })
})
