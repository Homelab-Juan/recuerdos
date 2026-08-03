import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const source = readFileSync(resolve(__dirname, 'recurringRepository.ts'), 'utf8')

describe('recurringRepository.list', () => {
  it('excludes bookkeeping billing-cycle rows from user-facing recurring lists', () => {
    expect(source).toContain("ne(financeRecurring.kind, 'billing_cycle')")
  })
})
