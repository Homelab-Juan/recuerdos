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

  it('marks each tab header with role="tab" and aria-selected state', () => {
    const src = fs.readFileSync(SWIPEABLE_TABS_FILE, 'utf-8');
    expect(src).toContain('accessibilityRole="tab"');
    expect(src).toContain('aria-selected={isActive}');
    expect(src).not.toContain('accessibilityState={{ selected: isActive }}');
  });

  it('wires tabs to their tabpanels with ids and aria-controls', () => {
    const src = fs.readFileSync(SWIPEABLE_TABS_FILE, 'utf-8');
    expect(src).toContain("'aria-controls': panelId(index)");
    expect(src).toContain('id: tabId(index)');
    expect(src).toContain('role="tabpanel"');
    expect(src).toContain('id={panelId}');
    expect(src).toContain('aria-labelledby={tabId}');
  });

  it('uses roving tabindex so only the active tab is in the tab order', () => {
    const src = fs.readFileSync(SWIPEABLE_TABS_FILE, 'utf-8');
    expect(src).toContain('tabIndex: isActive ? 0 : -1');
  });

  it('keeps inactive panes out of the keyboard/AT tree with a web-only inert effect', () => {
    const src = fs.readFileSync(SWIPEABLE_TABS_FILE, 'utf-8');
    expect(src).toContain("Platform.OS !== 'web'");
    expect(src).toContain("'inert' in node");
    expect(src).toContain('node.inert = !active');
  });

  it('supports ArrowLeft/ArrowRight/Home/End keyboard navigation on the tablist', () => {
    const src = fs.readFileSync(SWIPEABLE_TABS_FILE, 'utf-8');
    expect(src).toContain("addEventListener('keydown'");
    expect(src).toContain("event.key === 'ArrowLeft'");
    expect(src).toContain("event.key === 'ArrowRight'");
    expect(src).toContain("event.key === 'Home'");
    expect(src).toContain("event.key === 'End'");
    expect(src).toContain('tabs[next]?.focus()');
  });

  it('supports a controlled activeIndex for URL-driven tab state', () => {
    const src = fs.readFileSync(SWIPEABLE_TABS_FILE, 'utf-8');
    expect(src).toContain('activeIndex?: number;');
    expect(src).toContain('const isControlled = controlledActiveIndex !== undefined;');
  });

  it('uses paging + fast deceleration for snappy swipe feel', () => {
    const src = fs.readFileSync(SWIPEABLE_TABS_FILE, 'utf-8');
    expect(src).toContain('pagingEnabled');
    expect(src).toContain('decelerationRate="fast"');
    expect(src).toContain('disableIntervalMomentum={true}');
  });

  it('preloads adjacent tabs and retains visited pages', () => {
    const src = fs.readFileSync(SWIPEABLE_TABS_FILE, 'utf-8');
    expect(src).toContain('initialIndex - 1');
    expect(src).toContain('initialIndex + 1');
    expect(src).toContain('Visited pages remain mounted');
  });

  it('does not provide an active-only escape hatch', () => {
    const src = fs.readFileSync(SWIPEABLE_TABS_FILE, 'utf-8');
    expect(src).not.toContain('activeOnly?: boolean');
    expect(src).not.toContain('if (activeOnly) return next;');
    expect(src).toContain('visible={renderedIndices.includes(activeIndex)}');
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
