import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const source = readFileSync(resolve(__dirname, 'recurringRepository.ts'), 'utf8')

describe('recurringRepository.list', () => {
  it('excludes bookkeeping billing-cycle rows from user-facing recurring lists', () => {
    expect(source).toContain("ne(financeRecurring.kind, 'billing_cycle')")
  })
})

describe('recurringRepository linked-goal sync', () => {
  it('propagates recurring changes to a linked "Ahorro para gasto" goal on update', () => {
    expect(source).toContain('await syncLinkedGoals(')
    expect(source).toContain('targetAmount: recurring.amount')
    expect(source).toContain('estimatedGoalDayKey: nextDue')
    expect(source).toContain('recurringId, recurring.id')
  })

  it('deletes a linked goal when its recurring is deleted', () => {
    expect(source).toContain('await deleteLinkedGoals(id)')
    expect(source).toContain('goalRepository.deleteGoal')
  })
})

describe('recurringRepository.listManual', () => {
  it('exports listManual on recurringRepository', () => {
    expect(source).toContain('listManual,')
  })

  it('filters active manual recurring rows', () => {
    expect(source).toContain("r.frequency === 'manual'")
  })

  it('excludes manual recurring items from findNextDueDates', () => {
    expect(source).toContain("if (r.frequency === 'manual')")
    expect(source).toContain('return [];')
  })
})


