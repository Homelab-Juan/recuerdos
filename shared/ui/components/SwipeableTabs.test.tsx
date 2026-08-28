import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';
import { interpolateIndicator } from './swipeableTabsUtils';

// ─── Source-contract tests (no runtime import of the component needed) ─────────
const SWIPEABLE_TABS_FILE = path.resolve(__dirname, 'SwipeableTabs.tsx');

describe('SwipeableTabs — static source contract', () => {
  it('exports SwipeableTabs.Screen with correct displayName', () => {
    const src = fs.readFileSync(SWIPEABLE_TABS_FILE, 'utf-8');
    expect(src).toContain("SwipeableTabsScreen.displayName = 'SwipeableTabs.Screen'");
    expect(src).toContain('Object.assign(SwipeableTabsMain, {');
  });

  it('renders a tablist container for screen readers', () => {
    const src = fs.readFileSync(SWIPEABLE_TABS_FILE, 'utf-8');
    expect(src).toContain('accessibilityRole="tablist"');
  });

  it('marks each tab header with role="tab" and selected state', () => {
    const src = fs.readFileSync(SWIPEABLE_TABS_FILE, 'utf-8');
    expect(src).toContain('accessibilityRole="tab"');
    expect(src).toContain('accessibilityState={{ selected: isActive }}');
  });

  it('uses paging + fast deceleration for snappy swipe feel', () => {
    const src = fs.readFileSync(SWIPEABLE_TABS_FILE, 'utf-8');
    expect(src).toContain('pagingEnabled');
    expect(src).toContain('decelerationRate="fast"');
    expect(src).toContain('disableIntervalMomentum={true}');
  });

  it('preloads adjacent tabs (keep-alive window pattern)', () => {
    const src = fs.readFileSync(SWIPEABLE_TABS_FILE, 'utf-8');
    // Checks that both neighbours of activeIndex are included in the rendered set
    expect(src).toContain('activeIndex - 1');
    expect(src).toContain('activeIndex + 1');
  });

  it('supports Finance active-only tabs without changing the default', () => {
    const src = fs.readFileSync(SWIPEABLE_TABS_FILE, 'utf-8');
    expect(src).toContain('activeOnly?: boolean');
    expect(src).toContain('if (activeOnly) return next;');
    expect(src).toContain('? [initialIndex]');
    expect(src).toContain('<LazyTab visible={renderedIndices.includes(activeIndex)}');
  });

  it('memoizes the tab refresh context value and retains active-index refreshes', () => {
    const src = fs.readFileSync(SWIPEABLE_TABS_FILE, 'utf-8');
    expect(src).toContain('useMemo');
    expect(src).toContain(
      'const tabContextValue = useMemo(() => ({ refreshKey: tabRefreshKey }), [tabRefreshKey]);',
    );
    expect(src).toContain('value={tabContextValue}');
    expect(src).toContain('setTabRefreshKey((k) => k + 1);');
  });

  it('documents v1 horizontal-scroll restriction in code', () => {
    const src = fs.readFileSync(SWIPEABLE_TABS_FILE, 'utf-8');
    // Warn text or comment about disallowing nested horizontal scrollables
    expect(src.toLowerCase()).toMatch(/horizontal.*(scroll|content).*v1|v1.*(horizontal|scroll)/s);
  });
});

// ─── Interpolation unit tests ─────────────────────────────────────────────────
const LAYOUTS = [
  { x: 10, width: 80 },   // Tab 0
  { x: 100, width: 120 }, // Tab 1
  { x: 240, width: 70 },  // Tab 2
];
const W = 360; // container width (one tab width per page)

describe('interpolateIndicator — edge cases', () => {
  it('returns opacity 0 when layouts is empty', () => {
    expect(interpolateIndicator(0, W, [])).toMatchObject({ opacity: 0 });
  });

  it('returns opacity 0 when containerWidth is 0', () => {
    expect(interpolateIndicator(0, 0, LAYOUTS)).toMatchObject({ opacity: 0 });
  });

  it('clamps to first tab on negative scroll (over-scroll left)', () => {
    const r = interpolateIndicator(-50, W, LAYOUTS);
    expect(r.opacity).toBe(1);
    expect(r.x).toBe(10);
    expect(r.width).toBe(80);
  });

  it('clamps to last tab on scroll beyond max (over-scroll right)', () => {
    const r = interpolateIndicator(9000, W, LAYOUTS);
    expect(r.opacity).toBe(1);
    expect(r.x).toBe(240);
    expect(r.width).toBe(70);
  });
});

describe('interpolateIndicator — exact positions', () => {
  it('is exactly at Tab 0 when scrollX = 0', () => {
    const r = interpolateIndicator(0, W, LAYOUTS);
    expect(r.x).toBe(10);
    expect(r.width).toBe(80);
  });

  it('is exactly at Tab 1 when scrollX = 360', () => {
    const r = interpolateIndicator(360, W, LAYOUTS);
    expect(r.x).toBe(100);
    expect(r.width).toBe(120);
  });

  it('is exactly at Tab 2 when scrollX = 720', () => {
    const r = interpolateIndicator(720, W, LAYOUTS);
    expect(r.x).toBe(240);
    expect(r.width).toBe(70);
  });
});

describe('interpolateIndicator — mid-swipe interpolation', () => {
  it('interpolates x and width linearly at 50% between Tab 0 and Tab 1', () => {
    // scrollX = 180 → progress = 0.5 → ratio = 0.5, index = 0
    const r = interpolateIndicator(180, W, LAYOUTS);
    expect(r.x).toBe(10 + (100 - 10) * 0.5);     // 55
    expect(r.width).toBe(80 + (120 - 80) * 0.5);  // 100
  });

  it('interpolates x and width at 25% between Tab 1 and Tab 2', () => {
    // scrollX = 360 + 0.25 * 360 = 450 → progress = 1.25, index = 1, ratio = 0.25
    const r = interpolateIndicator(450, W, LAYOUTS);
    expect(r.x).toBe(100 + (240 - 100) * 0.25);       // 135
    expect(r.width).toBe(120 + (70 - 120) * 0.25);    // 107.5
  });

  it('interpolates x and width at 75% between Tab 1 and Tab 2', () => {
    // scrollX = 360 + 0.75 * 360 = 630 → progress = 1.75, index = 1, ratio = 0.75
    const r = interpolateIndicator(630, W, LAYOUTS);
    expect(r.x).toBeCloseTo(100 + (240 - 100) * 0.75);      // 205
    expect(r.width).toBeCloseTo(120 + (70 - 120) * 0.75);   // 82.5
  });
});
