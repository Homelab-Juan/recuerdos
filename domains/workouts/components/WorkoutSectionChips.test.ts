import fs from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'

const source = fs.readFileSync(path.resolve(__dirname, 'WorkoutSectionChips.tsx'), 'utf8')

describe('WorkoutSectionChips contract', () => {
  it('reads from WORKOUT_NAV_ITEMS and does not duplicate tab data', () => {
    expect(source).toContain('WORKOUT_NAV_ITEMS')
    expect(source).toContain("from '@/domains/workouts/constants/navItems'")
    // Ensure it does not define its own href list
    expect(source).not.toContain('GLOBAL_TAB_ITEMS')
  })

  it('uses Chip and ScrollableNav (gradient-fade) primitives', () => {
    expect(source).toContain('Chip')
    expect(source).toContain("from '@/shared/ui/components/Chip'")
    expect(source).toContain('ScrollableNav')
    expect(source).toContain("from '@/shared/ui/components/ScrollableNav'")
    // Must not use ScrollableNavContainer (older duplicate)
    expect(source).not.toContain('ScrollableNavContainer')
  })

  it('renders 5 finance sections with chip active state', () => {
    expect(source).toContain('WORKOUT_NAV_ITEMS.map')
    expect(source).toContain('selected={active}')
    expect(source).toContain('t(item.label)')
  })

  it('handles navigation via router push and active-path detection', () => {
    expect(source).toContain('usePathname')
    expect(source).toContain('useRouter')
    expect(source).toContain('router.push')
    expect(source).not.toContain('router.navigate')
    expect(source).toContain('isChipActive')
  })
})
