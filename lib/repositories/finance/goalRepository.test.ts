import { describe, expect, it, beforeEach, vi } from 'vitest'

const state = vi.hoisted(() => {
  const enqueued: Array<Record<string, unknown>> = []
  const inserted: Array<Record<string, unknown>> = []
  return { enqueued, inserted }
})

vi.mock('@/lib/db/driver', () => ({
  getDb: vi.fn(async () => createFakeDb()),
}))

vi.mock('@/lib/sync/queue', () => ({
  enqueueWrite: vi.fn(async (opts: any) => {
    state.enqueued.push(opts)
  }),
}))

vi.mock('@/lib/sync/syncIdMap', () => ({
  resolveFkField: vi.fn(async (_field: string, value: unknown) => value),
}))

function createFakeDb(): any {
  return {
    insert: (table: any) => ({
      values: async (row: Record<string, unknown>) => {
        state.inserted.push({ _table: table, ...row })
        return { row }
      },
    }),
  }
}

import { goalRepository } from './goalRepository'
import type { UserId } from '@/lib/types/branded'

const USER = 'user-1' as UserId

describe('goalRepository', () => {
  beforeEach(() => {
    state.enqueued.length = 0
    state.inserted.length = 0
  })

  it('creates a linked expense-saving goal with purpose and recurringId', async () => {
    const result = await goalRepository.create({
      userId: USER,
      name: 'Seguro de coche',
      pillar: 'savings',
      purpose: 'expense_saving',
      recurringId: 'rec-123',
      targetAmount: 500,
      startDayKey: '2026-08-25',
      estimatedGoalDayKey: '2027-06-30',
      isActive: true,
    })

    expect(state.inserted[0]).toMatchObject({
      purpose: 'expense_saving',
      recurringId: 'rec-123',
      targetAmount: 500,
    })

    expect(state.enqueued).toHaveLength(1)
    expect(state.enqueued[0]).toMatchObject({ operation: 'insert', tableName: 'finance_goals' })
    expect(result.queued).toBe(true)
    expect(result.data).toMatchObject({ purpose: 'expense_saving', recurringId: 'rec-123' })
  })

  it('defaults a plain goal to purpose goal and no recurringId', async () => {
    await goalRepository.create({
      userId: USER,
      name: 'Meta',
      pillar: 'savings',
      targetAmount: 1500,
      startDayKey: '2026-08-25',
      isActive: true,
    })

    expect(state.inserted[0]).toMatchObject({ purpose: 'goal', recurringId: null })
  })
})
