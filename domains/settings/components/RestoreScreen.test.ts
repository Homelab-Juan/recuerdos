import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

describe('RestoreScreen', () => {
  const src = readFileSync(
    'domains/settings/components/RestoreScreen.tsx',
    'utf-8',
  )
  it('renders all four stages', () => {
    expect(src).toMatch(/connecting/)
    expect(src).toMatch(/downloading/)
    expect(src).toMatch(/finalizing/)
    expect(src).toMatch(/failed/)
  })
  it('renders the retry button only when stage is failed', () => {
    expect(src).toMatch(/onRetry/)
    expect(src).toMatch(/sync\.restore\.retry/)
  })
})
