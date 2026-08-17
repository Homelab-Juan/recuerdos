import fs from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'

const SOURCE = fs.readFileSync(path.resolve(__dirname, 'WealthScreen.tsx'), 'utf8')

describe('Wealth screen contract', () => {
  it('uses domain hooks, theme tokens, and dedicated management sections', () => {
    expect(SOURCE).toContain('useWealthManagement')
    expect(SOURCE).toContain('useTheme')
    expect(SOURCE).toContain('GoalFormModal')
    expect(SOURCE).toContain('wealth.investments')
    expect(SOURCE).toContain('wealth.savings')
  })
})
