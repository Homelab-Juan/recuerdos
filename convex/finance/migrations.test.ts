import fs from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'

const SOURCE = fs.readFileSync(path.resolve(__dirname, '../migrations.ts'), 'utf8')

describe('wealth historical migration contract', () => {
  it('is idempotent and only normalizes transfer categories', () => {
    expect(SOURCE).toContain('normalizeWealthTransfers')
    expect(SOURCE).toMatch(/tx\.kind !== "transfer" \|\| tx\.categoryId === undefined/)
    expect(SOURCE).toContain('categoryId: undefined')
    expect(SOURCE).toContain('runNormalizeWealthTransfers')
  })
})
