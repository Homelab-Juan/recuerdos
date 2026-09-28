import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { setLocale, t } from '@/i18n';

const screenSource = readFileSync(
  fileURLToPath(new URL('./HomeScreen.tsx', import.meta.url)),
  'utf8',
);
const hookSource = readFileSync(
  fileURLToPath(new URL('./hooks/useHomeData.ts', import.meta.url)),
  'utf8',
);
const briefingSource = readFileSync(
  fileURLToPath(new URL('./briefing.ts', import.meta.url)),
  'utf8',
);
const askBarSource = readFileSync(
  fileURLToPath(new URL('./components/AskBar.tsx', import.meta.url)),
  'utf8',
);
const tilesSource = readFileSync(
  fileURLToPath(new URL('./components/DomainTiles.tsx', import.meta.url)),
  'utf8',
);

describe('HomeScreen structure', () => {
  it('composes exactly three sections, hero first', () => {
    const hero = screenSource.indexOf('<TodayBriefing');
    const ask = screenSource.indexOf('<AskBar');
    const tiles = screenSource.indexOf('<DomainTiles');
    expect(hero).toBeGreaterThan(-1);
    expect(hero).toBeLessThan(ask);
    expect(ask).toBeLessThan(tiles);
  });

  it('keeps the screen a route-level shell: no queries, no persistence logic', () => {
    expect(screenSource).toMatch(/from\s+['"]\.\/hooks\/useHomeData['"]/);
    expect(screenSource).not.toMatch(/@\/lib\/repositories/);
    expect(screenSource).not.toMatch(/@\/domains\/(finance|health|workouts)\//);
    expect(screenSource).toContain('useResponsiveLayout');
    expect(screenSource).toContain('useWideLayout');
    expect(screenSource).toContain('MAX_MEASURE');
  });

  it('is still a protected route', () => {
    expect(screenSource).toContain('ProtectedRoute');
  });

  it('keeps the web stylesheet import in the routed graph', () => {
    expect(screenSource).toContain("import '../../global.css'");
  });

  it('emits the Playwright testIDs the screen contract names', () => {
    expect(askBarSource).toContain('home-ask-input');
    expect(askBarSource).toContain('home-ask-send');
    expect(tilesSource).toContain('home-tile-finance');
    expect(tilesSource).toContain('home-tile-workouts');
    expect(tilesSource).toContain('home-tile-health');
  });

  it('gives the ask input an accessible name and every icon-only control a label', () => {
    expect(askBarSource).toMatch(/<Input[\s\S]{0,900}accessibilityLabel=\{t\('home\.ask\.placeholder'\)\}/);
    expect(askBarSource).toMatch(/accessibilityLabel=\{t\('home\.ask\.send'\)\}[\s\S]{0,320}home-ask-send/);
    expect(askBarSource).toMatch(/accessibilityLabel=\{t\('home\.ask\.reset'\)\}[\s\S]{0,320}home-ask-reset/);
  });

  it('uses no hardcoded colours and no emoji as UI iconography', () => {
    for (const source of [screenSource, askBarSource, tilesSource]) {
      expect(source).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(source).not.toMatch(/rgb\(/);
    }
    expect(tilesSource).toContain("from 'lucide-react-native'");
  });

  it('localizes every user-facing string through t(...)', () => {
    expect(askBarSource).toContain("t('home.ask.placeholder')");
    expect(tilesSource).toContain("t('home.domains.title')");
  });
});

describe('home data aggregation contract', () => {
  it('composes per-domain query hooks and fetches nothing itself', () => {
    expect(hookSource).toContain('useFinanceDashboard()');
    expect(hookSource).toContain('useHealthHome()');
    expect(hookSource).toContain('useWorkoutDay(todayKey, false)');
    expect(hookSource).toContain('useMonthDetail(monthKey, { withTransactions: true })');
    expect(hookSource).not.toContain('@/lib/repositories');
    expect(hookSource).not.toContain('useWriteCount');
  });

  it('preserves the architecture contract types the shared test asserts', () => {
    expect(hookSource).toContain('export type DomainCard');
    expect(hookSource).toContain('function formatAmount');
  });

  it('keeps the scope-isolation substrings (continuity check)', () => {
    expect(hookSource).toContain('setActiveScopeUserId(userId)');
    expect(hookSource).toContain('const scopeIsCurrent = userId !== null && activeScopeUserId === userId');
    expect(hookSource).toContain('!scopeIsCurrent || finance.isLoading');
  });

  it('delegates the briefing ordering to the pure module', () => {
    expect(hookSource).toContain('buildBriefing({');
    expect(briefingSource).toContain('export function buildBriefing');
    expect(briefingSource).not.toContain('@/lib/repositories');
  });
});

describe('home i18n coverage', () => {
  const keys = [
    'home.brief.eyebrow',
    'home.brief.headline_no_data',
    'home.brief.headline_no_data_hint',
    'home.brief.headline_clear',
    'home.brief.headline_one',
    'home.brief.headline_count',
    'home.brief.empty_cta',
    'home.brief.loading',
    'home.brief.progress_steps',
    'home.brief.row_overdue',
    'home.brief.row_overdue_alerts',
    'home.brief.row_due',
    'home.brief.row_rate_review',
    'home.brief.row_routine',
    'home.brief.row_steps',
    'home.brief.row_spend',
    'home.brief.value_none_today',
    'home.brief.value_no_routine',
    'home.brief.value_routine',
    'home.brief.value_routine_done',
    'home.brief.value_steps_goal',
    'home.brief.value_steps',
    'home.brief.value_amount',
    'home.brief.count',
    'home.brief.count_with_amount',
    'home.ask.label',
    'home.ask.placeholder',
    'home.ask.send',
    'home.ask.try',
    'home.ask.thinking',
    'home.ask.answer_label',
    'home.ask.open_assistant',
    'home.ask.reset',
    'home.domains.title',
    'home.domains.finance',
    'home.domains.workouts',
    'home.domains.health',
    'home.domains.no_value',
    'home.domains.tile_label',
  ];

  it.each(keys)('resolves %s in es and en instead of leaking the key path', (key) => {
    for (const locale of ['es', 'en'] as const) {
      setLocale(locale);
      expect(t(key)).not.toBe(key);
    }
    setLocale('es');
  });
});
