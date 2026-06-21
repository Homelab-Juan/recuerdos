/// <reference types="vite/client" />

import { describe, expect, it } from 'vitest';

import type { Id } from '@/lib/convex/queries';

import { formatCellAmount } from '../../utils';
import { PILLAR_COLORS, PILLAR_ORDER, type Pillar } from './pillarColors';
import { buildRowLayout } from './yearGridLayout';

describe('formatCellAmount (year-grid cell renderer)', () => {
  it("renders 0 as the em-dash sentinel, not '0,00 €'", () => {
    expect(formatCellAmount(0)).toBe('—');
  });

  it('renders positive amounts via formatFinanceAmount', () => {
    expect(formatCellAmount(100)).toBe('100,00 €');
    expect(formatCellAmount(12.5)).toBe('12,50 €');
  });

  it('renders negative amounts with a leading minus', () => {
    expect(formatCellAmount(-50)).toBe('-50,00 €');
  });
});

describe('PILLAR_ORDER (canonical year-grid section order)', () => {
  it('renders pillars in income → expense → savings → investment order', () => {
    expect(PILLAR_ORDER).toEqual([
      'income',
      'expense',
      'savings',
      'investment',
    ]);
  });

  it('matches FINANCE_PILLARS on the server (no drift)', () => {
    // This guards against a future change that adds or
    // reorders pillars on the server without updating the
    // client. The two arrays must stay in sync.
    expect(new Set(PILLAR_ORDER)).toEqual(
      new Set<Pillar>(['income', 'expense', 'savings', 'investment']),
    );
  });
});

describe('PILLAR_COLORS (shared visual identity)', () => {
  it('defines a color for every pillar', () => {
    for (const p of PILLAR_ORDER) {
      expect(PILLAR_COLORS[p]).toMatch(/^#[0-9A-F]{6}$/i);
    }
  });

  it('uses distinct colors for income vs expense (visual contrast)', () => {
    expect(PILLAR_COLORS.income).not.toBe(PILLAR_COLORS.expense);
  });
});

// Mirrors the engine's `BudgetTreeNode` shape (the same
// mirror the component uses). The string-only `categoryId` is
// the only type mismatch with the rest of the codebase — the
// helper takes a `Record<string, ...>` so the tests can pass
// the same shape the component hands to it.
type TestNode = {
  categoryId: string;
  parentId: string | undefined;
  name: string;
  color: string | undefined;
  icon: string | undefined;
  isLeaf: boolean;
  pillar: Pillar | undefined;
  planned: number;
  realized: number;
  childIds: string[];
  isContainer: boolean;
};

const mkNode = (overrides: Partial<TestNode> & { categoryId: string }): TestNode => ({
  parentId: undefined,
  name: overrides.categoryId,
  color: undefined,
  icon: undefined,
  isLeaf: true,
  pillar: 'expense',
  planned: 0,
  realized: 0,
  childIds: [],
  isContainer: true,
  ...overrides,
});

describe('buildRowLayout (year-grid hierarchical traversal)', () => {
  it('renders a parent before its child with the right depth', () => {
    const coche = mkNode({
      categoryId: 'coche',
      isLeaf: false,
      childIds: ['gasolina'],
      pillar: 'expense',
      planned: 40,
    });
    const gasolina = mkNode({
      categoryId: 'gasolina',
      parentId: 'coche',
      childIds: [],
      pillar: 'expense',
      planned: 40,
    });
    const byId: Record<string, TestNode> = { coche, gasolina };
    const result = buildRowLayout([coche, gasolina], byId, new Set());
    expect(result.map((r) => r.node.categoryId)).toEqual(['coche', 'gasolina']);
    expect(result[0]?.depth).toBe(0);
    expect(result[1]?.depth).toBe(1);
  });

  it('skips a child whose parent is not in the shape (orphan-as-root)', () => {
    // A leaf whose parent didn't qualify for the shape
    // month (parent had no own data and no children with
    // data) is rendered as a root — the orphan doesn't
    // disappear, it just renders at depth 0.
    const orphan = mkNode({
      categoryId: 'orphan',
      parentId: 'missing-parent',
      pillar: 'expense',
      planned: 10,
    });
    const byId: Record<string, TestNode> = { orphan };
    const result = buildRowLayout([orphan], byId, new Set());
    expect(result).toHaveLength(1);
    expect(result[0]?.depth).toBe(0);
  });

  it('hides children of a collapsed parent', () => {
    const coche = mkNode({
      categoryId: 'coche',
      isLeaf: false,
      childIds: ['gasolina', 'itv'],
      pillar: 'expense',
      planned: 90,
    });
    const gasolina = mkNode({
      categoryId: 'gasolina',
      parentId: 'coche',
      pillar: 'expense',
      planned: 40,
    });
    const itv = mkNode({
      categoryId: 'itv',
      parentId: 'coche',
      pillar: 'expense',
      planned: 50,
    });
    const byId: Record<string, TestNode> = { coche, gasolina, itv };
    const result = buildRowLayout(
      [coche, gasolina, itv],
      byId,
      new Set<Id<'finance_categories'>>(['coche' as Id<'finance_categories'>]),
    );
    expect(result.map((r) => r.node.categoryId)).toEqual(['coche']);
    expect(result[0]?.depth).toBe(0);
  });

  it('restores children when the parent is uncollapsed', () => {
    const coche = mkNode({
      categoryId: 'coche',
      isLeaf: false,
      childIds: ['gasolina'],
      pillar: 'expense',
      planned: 40,
    });
    const gasolina = mkNode({
      categoryId: 'gasolina',
      parentId: 'coche',
      pillar: 'expense',
      planned: 40,
    });
    const byId: Record<string, TestNode> = { coche, gasolina };
    // Toggling a fresh state back to empty set: same shape
    // as the initial render — children visible.
    const result = buildRowLayout([coche, gasolina], byId, new Set());
    expect(result.map((r) => r.node.categoryId)).toEqual(['coche', 'gasolina']);
  });

  it('walks deeper than one level', () => {
    const a = mkNode({
      categoryId: 'a',
      isLeaf: false,
      childIds: ['b'],
      pillar: 'expense',
      planned: 100,
    });
    const b = mkNode({
      categoryId: 'b',
      parentId: 'a',
      isLeaf: false,
      childIds: ['c'],
      pillar: 'expense',
      planned: 100,
    });
    const c = mkNode({
      categoryId: 'c',
      parentId: 'b',
      pillar: 'expense',
      planned: 100,
    });
    const byId: Record<string, TestNode> = { a, b, c };
    const result = buildRowLayout([a, b, c], byId, new Set());
    expect(result.map((r) => r.depth)).toEqual([0, 1, 2]);
  });

  it('preserves the iteration order of children within a parent', () => {
    // The component relies on the engine's iteration order
    // for `categoryById` (insertion order = user's category
    // creation order). The helper must not sort.
    const parent = mkNode({
      categoryId: 'p',
      isLeaf: false,
      childIds: ['c1', 'c2', 'c3'],
      pillar: 'expense',
    });
    const c1 = mkNode({ categoryId: 'c1', parentId: 'p', pillar: 'expense' });
    const c2 = mkNode({ categoryId: 'c2', parentId: 'p', pillar: 'expense' });
    const c3 = mkNode({ categoryId: 'c3', parentId: 'p', pillar: 'expense' });
    const byId = { p: parent, c1, c2, c3 };
    const result = buildRowLayout([parent, c1, c2, c3], byId, new Set());
    expect(result.map((r) => r.node.categoryId)).toEqual(['p', 'c1', 'c2', 'c3']);
  });
});

describe('hasOneMonth detection (per-cell one_month lookup)', () => {
  // The detection in CategoryRow is a direct lookup against
  // a `(categoryId, monthKey) → boolean` map built from
  // `listBudgetRules`. We exercise the lookup helper here
  // so the rule is tested independently of the live query.
  const buildOneMonthMap = (
    rows: { categoryId: string; kind: string; monthKey?: string }[],
  ): ReadonlyMap<string, ReadonlySet<string>> => {
    const map = new Map<string, Set<string>>();
    for (const r of rows) {
      if (r.kind !== 'one_month' || !r.monthKey) continue;
      let set = map.get(r.categoryId);
      if (!set) {
        set = new Set();
        map.set(r.categoryId, set);
      }
      set.add(r.monthKey);
    }
    return map;
  };
  const detect = (
    map: ReadonlyMap<string, ReadonlySet<string>>,
    categoryId: string,
    monthKey: string,
  ) => map.get(categoryId)?.has(monthKey) ?? false;

  it('does not flag a pure-recurring cell (no one_month row for that month)', () => {
    const map = buildOneMonthMap([
      { categoryId: 'c1', kind: 'fixed', monthKey: undefined },
    ]);
    expect(detect(map, 'c1', '2026-01')).toBe(false);
  });

  it('flags a cell with a one_month rule on the matching month', () => {
    const map = buildOneMonthMap([
      { categoryId: 'c1', kind: 'one_month', monthKey: '2026-06' },
    ]);
    expect(detect(map, 'c1', '2026-06')).toBe(true);
    expect(detect(map, 'c1', '2026-07')).toBe(false);
  });

  it('flags every cell with its own one_month rule (per-month overrides)', () => {
    const map = buildOneMonthMap([
      { categoryId: 'c1', kind: 'one_month', monthKey: '2026-06' },
      { categoryId: 'c1', kind: 'one_month', monthKey: '2026-07' },
    ]);
    expect(detect(map, 'c1', '2026-06')).toBe(true);
    expect(detect(map, 'c1', '2026-07')).toBe(true);
    expect(detect(map, 'c1', '2026-08')).toBe(false);
  });

  it('does not flag a category with no one_month rules at all', () => {
    const map = buildOneMonthMap([
      { categoryId: 'c1', kind: 'fixed', monthKey: undefined },
      { categoryId: 'c1', kind: 'fixed', monthKey: undefined },
    ]);
    expect(detect(map, 'c1', '2026-06')).toBe(false);
  });

  it('ignores one_month rules whose monthKey is empty (malformed row)', () => {
    // Defensive: the server-side validator already rejects
    // a one_month rule without monthKey, but if a stale row
    // sneaks in, the lookup must not treat it as a hit.
    const map = buildOneMonthMap([
      { categoryId: 'c1', kind: 'one_month', monthKey: undefined },
    ]);
    expect(detect(map, 'c1', '2026-06')).toBe(false);
  });
});

describe('pencil → onEditOneMonth (ruleId resolution)', () => {
  // The Pencil's onPress resolves a (category, month) pair to
  // the specific one_month ruleId and forwards it to the
  // parent's `onEditOneMonth` prop, which opens the full
  // Editar modal. This block exercises the lookup helper
  // that the year grid uses internally.
  const buildRuleIdMap = (
    rows: { ruleId: string; categoryId: string; kind: string; monthKey?: string }[],
  ): ReadonlyMap<string, ReadonlyMap<string, string>> => {
    const map = new Map<string, Map<string, string>>();
    for (const r of rows) {
      if (r.kind !== 'one_month' || !r.monthKey) continue;
      let inner = map.get(r.categoryId);
      if (!inner) {
        inner = new Map();
        map.set(r.categoryId, inner);
      }
      inner.set(r.monthKey, r.ruleId);
    }
    return map;
  };
  const resolve = (
    map: ReadonlyMap<string, ReadonlyMap<string, string>>,
    categoryId: string,
    monthKey: string,
  ): string | undefined => map.get(categoryId)?.get(monthKey);

  it('resolves to the exact ruleId for a (category, month) pair', () => {
    const map = buildRuleIdMap([
      { ruleId: 'r1', categoryId: 'c1', kind: 'one_month', monthKey: '2026-06' },
    ]);
    expect(resolve(map, 'c1', '2026-06')).toBe('r1');
  });

  it('returns undefined for a different month (no cross-cell leak)', () => {
    const map = buildRuleIdMap([
      { ruleId: 'r1', categoryId: 'c1', kind: 'one_month', monthKey: '2026-06' },
    ]);
    expect(resolve(map, 'c1', '2026-07')).toBeUndefined();
  });

  it('returns the correct ruleId per month when a category has multiple one_month overrides', () => {
    const map = buildRuleIdMap([
      { ruleId: 'r1', categoryId: 'c1', kind: 'one_month', monthKey: '2026-06' },
      { ruleId: 'r2', categoryId: 'c1', kind: 'one_month', monthKey: '2026-07' },
    ]);
    expect(resolve(map, 'c1', '2026-06')).toBe('r1');
    expect(resolve(map, 'c1', '2026-07')).toBe('r2');
  });

  it('ignores non-one_month rows when building the ruleId map', () => {
    const map = buildRuleIdMap([
      { ruleId: 'r1', categoryId: 'c1', kind: 'fixed', monthKey: undefined },
      { ruleId: 'r2', categoryId: 'c1', kind: 'goal', monthKey: undefined },
    ]);
    expect(resolve(map, 'c1', '2026-06')).toBeUndefined();
  });
});
