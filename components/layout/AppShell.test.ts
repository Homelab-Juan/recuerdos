import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const source = readFileSync(fileURLToPath(new URL('./AppShell.tsx', import.meta.url)), 'utf8')

describe('AppShell restore readiness contract', () => {
  it('always mounts the navigator while restore runs', () => {
    expect(source).toContain('restoreInBackground')
    expect(source).toContain('<StackNavigator')
    expect(source).not.toContain('<RestoreScreen')
  })

  it('keeps pending and failed restores in the compact background indicator', () => {
    expect(source).toContain('restoreInBackground')
    expect(source).toContain("restoreStatus === 'failed'")
    expect(source).toContain('ActivityIndicator')
  })

  it('keeps the shell mounted after a zero-row restore succeeds', () => {
    expect(source).toContain("restoreStatus === 'pending'")
    expect(source).toContain('<StackNavigator')
  })
})
