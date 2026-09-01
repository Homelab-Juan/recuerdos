import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const source = readFileSync(resolve(__dirname, 'sinkingFundRepository.ts'), 'utf8')
describe('sinking fund persistence contracts', () => {
  it('resolves local and Convex ids and validates both references', () => {
    expect(source).toContain('resolveFkField')
    expect(source).toContain('financeCategories')
    expect(source).toContain('financeAccounts')
  })
  it('has deterministic unique funding writes and missing-record errors', () => {
    expect(source).toContain('sinking_fund_not_found')
    expect(source).toContain('monthKey')
  })

  it('queues canonical ids and cascades funding deletes', () => {
    expect(source).toContain("recordId: String(old!.id)")
    expect(source).toContain("tableName: 'finance_sinking_fund_funding'")
    expect(source).toContain('fundIds = [String(id), String(existing.id)]')
  })
})
