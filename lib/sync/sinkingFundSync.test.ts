import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const strategies = readFileSync(resolve(__dirname, '../../convex/sync/strategies.ts'), 'utf8')
const pull = readFileSync(resolve(__dirname, '../../convex/sync/getChangesSince.ts'), 'utf8')
const apply = readFileSync(resolve(__dirname, '../../convex/sync/applyChanges.ts'), 'utf8')
describe('sinking fund sync contracts', () => {
  it('uses the declared pull index', () => expect(strategies).toContain('finance_sinking_funds:       { kind: "user", index: "by_user_updatedAt"'))
  it('validates parent and optional category on writes', () => {
    expect(apply).toContain('finance_categories')
    expect(apply).toContain('finance_sinking_funds')
    expect(pull).toContain('finance_sinking_fund_funding')
  })

  it('preserves explicit category unlink and cascades remote children', () => {
    expect(apply).toContain('raw.categoryId === null')
    expect(apply).toContain('ctx.db.replace("finance_sinking_funds"')
    expect(apply).toContain('recordDeletion(ctx, userId, "finance_sinking_fund_funding"')
    expect(apply).toContain('Number.isFinite(patched.fundedAmount)')
  })

  it('handles funding deletes before field validation and tombstones them', () => {
    expect(apply).toContain('if (operation === "delete") {')
    expect(apply).toContain('await recordDeletion(ctx, userId, "finance_sinking_fund_funding", doc._id)')
    expect(apply.indexOf('if (operation === "delete") {')).toBeLessThan(apply.indexOf('typeof patched.monthKey'))
  })

  it('remaps funding update parents and resolves unique-key conflicts', () => {
    expect(apply).toContain('insertIdMap[patched.sinkingFundId as string]')
    expect(apply).toContain('by_user_fund_month')
    expect(apply).toContain('String(doc._id) < String(conflict._id)')
    expect(apply).toContain('recordDeletion(ctx, userId, "finance_sinking_fund_funding", loser._id)')
  })
})
