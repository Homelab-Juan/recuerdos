import fs from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'

const SOURCE = fs.readFileSync(path.resolve(__dirname, 'wealthRepository.ts'), 'utf8')

describe('wealth repository local-first contract', () => {
  it('writes groups, assets, and allocation lines through SQLite and sync queue', () => {
    expect(SOURCE).toContain('financeInvestmentGroups')
    expect(SOURCE).toContain('financeInvestmentAssets')
    expect(SOURCE).toContain('financeWealthAllocations')
    expect(SOURCE.match(/enqueueWrite\(/g)?.length).toBeGreaterThanOrEqual(5)
    expect(SOURCE).not.toContain("from 'convex/")
  })

  it('queues deletion of replaced allocation lines before inserting replacements', () => {
    expect(SOURCE).toMatch(/oldRows[\s\S]*operation: 'delete'[\s\S]*finance_wealth_allocations/)
  })
})
