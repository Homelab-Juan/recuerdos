/**
 * The ViewSpec path.
 *
 * A diary entry is generated content, so it renders through
 * `lib/ai/v2/blocks/registry.tsx` — that is the whole point of the registry
 * (see docs/decisions/0005-ai-chat-view-generation.md). This file pins the
 * contract that makes it safe: the spec is validated by the same `parseViewSpec`
 * the model's output is, a malformed entry yields `null` rather than a broken
 * block, and the stats are the entry's own metrics, not recomputed ones.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocale } from '@/i18n';

vi.mock('@/lib/kvStore', () => ({
  getItem: vi.fn(() => undefined),
  setItem: vi.fn(() => true),
  getStringItem: vi.fn(() => undefined),
  setStringItem: vi.fn(() => true),
  removeItem: vi.fn(() => true),
}));
vi.mock('@/lib/ai/v2/sql/execute', () => ({
  runAssistantQuery: vi.fn(async () => ({ ok: true, rows: [], sql: '', truncated: false, durationMs: 0 })),
}));

const { parseViewSpec } = await import('@/lib/ai/v2/viewSpec');
const { t } = await import('@/i18n');
const { buildEntry, emptyDayData } = await import('./journal');
const { formatDiaryMoney } = await import('./format');
const { entryToViewSpec } = await import('./view');

const NOW = new Date('2026-09-28T12:00:00.000Z');
const TODAY = '2026-09-28';

const FULL = buildEntry(
  {
    ...emptyDayData(TODAY),
    workouts: [{ name: 'Gym', seconds: 3_000 }],
    expenses: [
      { name: 'Groceries', category: 'Food', amount: 62.5 },
      { name: 'Cafe', category: 'Food', amount: 4.2 },
    ],
    income: [{ name: 'Salary', amount: 900 }],
    health: [{ type: 'steps', value: 8_400 }],
  },
  NOW,
);

const EMPTY = buildEntry(emptyDayData(TODAY), NOW);

beforeEach(() => {
  setLocale('en');
});

describe('entryToViewSpec', () => {
  it('produces a spec that passes the shared validator', () => {
    const spec = entryToViewSpec(FULL, 'en');
    expect(spec).not.toBeNull();
    const reparsed = parseViewSpec(spec);
    expect(reparsed.ok).toBe(true);
  });

  it('ids the spec by its day, so a refinement can address it', () => {
    expect(entryToViewSpec(FULL, 'en')?.id).toBe(`diary-${TODAY}`);
  });

  it('leads with a stat group of the entry\'s own metrics, in the entry\'s order', () => {
    const spec = entryToViewSpec(FULL, 'en');
    const stats = spec?.blocks.find((block) => block.type === 'statGroup');
    expect(stats?.type).toBe('statGroup');
    if (stats?.type !== 'statGroup') return;
    // Nothing appears in the view that the entry does not hold, and nothing the
    // entry holds is recomputed on the way out.
    expect(stats.stats.map((stat) => stat.value)).toEqual(FULL.metrics.map((metric) => metric.value));
    expect(stats.stats.map((stat) => stat.label)).toEqual(
      FULL.metrics.map((metric) => t(`diary.metric.${metric.key}`)),
    );
  });

  it('lists the individual activities with their kind and formatted value', () => {
    const spec = entryToViewSpec(FULL, 'en');
    const list = spec?.blocks.find((block) => block.type === 'list');
    expect(list?.type).toBe('list');
    if (list?.type !== 'list') return;
    expect(list.items.map((item) => item.title)).toEqual(FULL.activities.map((activity) => activity.label));
    expect(list.items.find((item) => item.title === 'Groceries')?.value).toBe(
      formatDiaryMoney(62.5, 'en'),
    );
    expect(list.items.find((item) => item.title === 'Groceries')?.subtitle).toBe(t('diary.kind.expense'));
  });

  it('states the completeness of the day in words, not only in tone', () => {
    const rich = entryToViewSpec(FULL, 'en')?.blocks.find((block) => block.type === 'insight');
    const empty = entryToViewSpec(EMPTY, 'en')?.blocks.find((block) => block.type === 'insight');
    expect(rich?.type === 'insight' && rich.insight.text).toContain('Several sources');
    expect(empty?.type === 'insight' && empty.insight.text).toContain('Nothing was recorded');
  });

  it('omits a stat group and a list when the day has nothing to show', () => {
    const spec = entryToViewSpec(EMPTY, 'en');
    expect(spec?.blocks.some((block) => block.type === 'statGroup')).toBe(false);
    expect(spec?.blocks.some((block) => block.type === 'list')).toBe(false);
    // An empty day still renders one block, so the spec stays valid.
    expect(spec?.blocks).toHaveLength(1);
  });

  it('marks a partial read as partial rather than presenting it as complete', () => {
    const partial = { ...FULL, failed: ['money' as const] };
    expect(entryToViewSpec(partial, 'en')?.partial).toBe(true);
    expect(entryToViewSpec(FULL, 'en')?.partial).toBe(false);
  });

  it('summarises the entry in the one-line reading', () => {
    expect(entryToViewSpec(FULL, 'en')?.summary).toBeTruthy();
  });

  it('never returns a spec the validator would reject, whatever the entry holds', () => {
    const hostile = [
      { ...FULL, activities: [] },
      { ...FULL, status: 'excellent' },
      { ...FULL, dayKey: 'nope' },
      { ...FULL, summary: { kind: 'day', minutes: Number.NaN } },
    ] as unknown as typeof FULL[];

    for (const entry of hostile) {
      const spec = entryToViewSpec(entry, 'en');
      expect(spec === null || parseViewSpec(spec).ok, JSON.stringify(entry.summary)).toBe(true);
    }
  });
});
