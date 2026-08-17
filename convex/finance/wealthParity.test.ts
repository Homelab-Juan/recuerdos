import fs from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'

const createSource = fs.readFileSync(path.resolve(__dirname, 'createTransaction.ts'), 'utf8')
const updateSource = fs.readFileSync(path.resolve(__dirname, 'updateTransaction.ts'), 'utf8')

describe('wealth transfer Convex parity', () => {
  it('does not persist or authorize categories on transfers', () => {
    expect(createSource).toContain('args.kind !== "initial_balance" && args.kind !== "transfer"')
    expect(updateSource).toContain('(args.kind ?? tx.kind) === "transfer" ? undefined')
    expect(updateSource).toContain('next.kind !== "transfer"')
  })
})
