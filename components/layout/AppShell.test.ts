import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const source = readFileSync(fileURLToPath(new URL('./AppShell.tsx', import.meta.url)), 'utf8')

describe('AppShell restore readiness contract', () => {
  it('explicitly blocks every non-ready authenticated state', () => {
    expect(source).toContain("localDataReady === 'checking'")
    expect(source).toContain("localDataReady === 'error'")
    expect(source).toContain("localDataReady === 'error'")
    expect(source).toContain("localDataReady === 'empty'")
    expect(source).toContain('<StackNavigator')
  })

  it('keeps pending and failed restores in the compact background indicator', () => {
    expect(source).toContain('restoreInBackground')
    expect(source).toContain("restoreStatus === 'failed'")
    expect(source).toContain('ActivityIndicator')
  })

  it('allows the shell after a zero-row restore succeeds', () => {
    expect(source).toContain("restoreStatus !== 'done'")
    expect(source).toContain('<StackNavigator')
  })
})
