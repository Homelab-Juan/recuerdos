import fs from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'

const barSource = fs.readFileSync(path.resolve(__dirname, 'GlobalTabBar.tsx'), 'utf8')
const itemsSource = fs.readFileSync(path.resolve(__dirname, 'globalTabItems.ts'), 'utf8')

describe('GlobalTabBar contract', () => {
  it('uses exactly 5 global tab items', () => {
    expect(itemsSource).toContain('GLOBAL_TAB_ITEMS')
    // Count href entries — should be exactly 5
    const hrefMatches = itemsSource.match(/href:\s*['"]/g) ?? []
    expect(hrefMatches.length).toBe(5)
    // Verify bar consumes the constant
    expect(barSource).toContain('GLOBAL_TAB_ITEMS')
    expect(barSource).toContain('globalTabItems')
  })

  it('has fixed height 56pt of tab content excluding safe-area inset', () => {
    expect(barSource).toContain('height: 56')
    // Ensure safe-area is applied as padding outside the 56 content
    expect(barSource).toContain('paddingBottom')
    expect(barSource).toContain('safeBottom')
    expect(barSource).toContain('useSafeAreaInsets')
  })

  it('renders icon + label for each tab and is non-scrolling', () => {
    // Each item has an icon
    expect(itemsSource).toContain('icon')
    expect(itemsSource).toContain('House')
    expect(itemsSource).toContain('Wallet')
    expect(itemsSource).toContain('Heart')
    expect(itemsSource).toContain('DoorOpen')
    // Footprints or running icon for Entreno
    expect(itemsSource).toMatch(/Footprints|Activity|Dumbbell|Running/)
    // Bar renders icon and label
    expect(barSource).toContain('<Icon')
    expect(barSource).toContain('t(item.labelKey)')
    // Non-scrolling: flex row space-around, not ScrollableNav
    expect(barSource).not.toContain('ScrollableNav')
    expect(barSource).toContain('flexDirection')
    expect(barSource).toContain('space-around')
  })

  it('keeps 56pt identical in both themes', () => {
    // Both themes share same container height, no theme-conditional height
    const heightMatches = barSource.match(/height:\s*56/g) ?? []
    expect(heightMatches.length).toBeGreaterThanOrEqual(2)
    // Victorian decoration must not add height beyond constant — no topRail/baseMolding
    expect(barSource).not.toContain('topRail')
    expect(barSource).not.toContain('baseMolding')
  })

  it('defines href, labelKey and icon shape for all 5 domains', () => {
    expect(itemsSource).toContain('href')
    expect(itemsSource).toContain('labelKey')
    expect(itemsSource).toContain('icon')
    expect(itemsSource).toContain("href: '/'")
    expect(itemsSource).toContain("href: '/finance'")
    expect(itemsSource).toContain("href: '/workouts'")
    expect(itemsSource).toContain("href: '/health'")
    expect(itemsSource).toContain("href: '/hogar'")
  })
})
