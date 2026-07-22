/// <reference types="vite/client" />

import { describe, expect, it } from 'vitest';

import type { BudgetTree, BudgetTreeNode } from '../../hooks/useBudgetTree';
import type { BudgetYearGrid } from '../../hooks/useBudgetYearGrid';
import type { Id } from '@/lib/convex/queries';
import type { Pillar } from './pillarColors';
import { computePillarSubtotals } from './yearGridSubtotals';

const mkNode = (
  categoryId: string,
  overrides: Partial<BudgetTreeNode> = {},
): BudgetTreeNode => ({
  categoryId,
  parentId: undefined,
  name: categoryId,
  color: undefined,
  icon: undefined,
  isLeaf: true,
  pillar: 'expense',
  planned: 0,
  realized: 0,
  actualRealized: 0,
  childIds: [],
  isContainer: true,
  ...overrides,
});

const mkTree = (
  monthKey: string,
  nodes: BudgetTreeNode[],
): BudgetTree => {
  const byCategoryId: Record<string, BudgetTreeNode> = {};
  for (const n of nodes) byCategoryId[n.categoryId] = n;
  return {
    monthKey,
    today: `${monthKey}-15`,
    nodes,
    byCategoryId,
    incomeCategoryIds: [],
    expenseCategoryIds: [],
    isEmpty: nodes.length === 0,
  };
};

const mkGrid = (year: number, months: string[], byMonth: Record<string, BudgetTreeNode[]>): BudgetYearGrid => {
  const trees: Record<string, BudgetTree> = {};
  for (const m of months) {
    trees[m] = mkTree(m, byMonth[m] ?? []);
  }
  return {
    year,
    today: `${year}-06-15`,
    months,
    byMonth: trees,
  };
};

function mkCollapsedSet(...ids: string[]): ReadonlySet<Id<'finance_categories'>> {
  return new Set(ids as Id<'finance_categories'>[]);
}

/**
 * Re-implementation of the legacy YearGridView `SubtotalCells`
 * algorithm, used only to prove the new shared function matches
 * the old behavior.
 */
function legacyYearGridViewSubtotals(
  grid: BudgetYearGrid,
  pillar: Pillar,
  collapsedParents: ReadonlySet<string>,
): number[] {
  return grid.months.map((m) => {
    const tree = grid.byMonth[m];
    if (!tree) return 0;
    let sum = 0;
    const visit = (node: BudgetTreeNode) => {
      const isParent = node.childIds.length > 0;
      if (isParent) {
        if (collapsedParents.has(node.categoryId)) {
          sum += node.planned;
          return;
        }
        for (const childId of node.childIds) {
          const child = tree.byCategoryId[childId];
          if (child) visit(child);
        }
        return;
      }
      sum += node.planned;
    };
    for (const n of tree.nodes) {
      if (n.pillar !== pillar) continue;
      const parentId = n.parentId;
      const parentInTree =
        parentId !== undefined && tree.byCategoryId[parentId] !== undefined;
      if (parentInTree) continue;
      visit(n);
    }
    return sum;
  });
}

/**
 * Re-implementation of the legacy PlanningYearGrid
 * `PillarSubtotalCells` algorithm, used only to prove the new
 * shared function matches the old behavior.
 */
function legacyPlanningYearGridSubtotals(
  grid: BudgetYearGrid,
  pillar: Pillar,
  collapsedParents: ReadonlySet<string>,
): { planned: number[]; actualRealized: number[] } {
  const planned: number[] = [];
  const actualRealized: number[] = [];
  for (const m of grid.months) {
    const tree = grid.byMonth[m];
    if (!tree) {
      planned.push(0);
      actualRealized.push(0);
      continue;
    }
    let plannedSum = 0;
    let actualSum = 0;
    const visit = (node: BudgetTreeNode) => {
      if (node.childIds.length > 0) {
        if (collapsedParents.has(node.categoryId)) {
          plannedSum += node.planned;
          actualSum += node.actualRealized ?? 0;
          return;
        }
        for (const childId of node.childIds) {
          const child = tree.byCategoryId[childId];
          if (child) visit(child);
        }
        return;
      }
      plannedSum += node.planned;
      actualSum += node.actualRealized ?? 0;
    };
    for (const n of tree.nodes) {
      if (n.pillar !== pillar) continue;
      const parentId = n.parentId;
      const parentInTree =
          parentId !== undefined && tree.byCategoryId[parentId] !== undefined;
      if (parentInTree) continue;
      visit(n);
    }
    planned.push(plannedSum);
    actualRealized.push(actualSum);
  }
  return { planned, actualRealized };
}

describe('computePillarSubtotals', () => {
  it('returns zero arrays for an empty grid', () => {
    const grid = mkGrid(2026, ['2026-01', '2026-02'], {
      '2026-01': [],
      '2026-02': [],
    });
    const result = computePillarSubtotals(grid, 'expense', mkCollapsedSet());
    expect(result.planned).toEqual([0, 0]);
    expect(result.actualRealized).toEqual([0, 0]);
    expect(result.yearPlanned).toBe(0);
    expect(result.yearActualRealized).toBe(0);
  });

  it('sums only nodes matching the requested pillar', () => {
    const grid = mkGrid(2026, ['2026-01'], {
      '2026-01': [
        mkNode('inc', { pillar: 'income', planned: 100, actualRealized: 90 }),
        mkNode('exp', { pillar: 'expense', planned: 50, actualRealized: 40 }),
      ],
    });
    const income = computePillarSubtotals(grid, 'income', mkCollapsedSet());
    const expense = computePillarSubtotals(grid, 'expense', mkCollapsedSet());
    expect(income.planned).toEqual([100]);
    expect(income.actualRealized).toEqual([90]);
    expect(expense.planned).toEqual([50]);
    expect(expense.actualRealized).toEqual([40]);
  });

  it('avoids double-counting when a parent is expanded', () => {
    const grid = mkGrid(2026, ['2026-01'], {
      '2026-01': [
        mkNode('parent', {
          isLeaf: false,
          pillar: 'expense',
          planned: 100,
          actualRealized: 80,
          childIds: ['child1', 'child2'],
        }),
        mkNode('child1', {
          parentId: 'parent',
          planned: 40,
          actualRealized: 30,
        }),
        mkNode('child2', {
          parentId: 'parent',
          planned: 60,
          actualRealized: 50,
        }),
      ],
    });
    const result = computePillarSubtotals(grid, 'expense', mkCollapsedSet());
    expect(result.planned).toEqual([100]);
    expect(result.actualRealized).toEqual([80]);
  });

  it('counts a collapsed parent aggregate instead of its children', () => {
    const grid = mkGrid(2026, ['2026-01'], {
      '2026-01': [
        mkNode('parent', {
          isLeaf: false,
          pillar: 'expense',
          planned: 999,
          actualRealized: 888,
          childIds: ['child1'],
        }),
        mkNode('child1', {
          parentId: 'parent',
          planned: 10,
          actualRealized: 5,
        }),
      ],
    });
    const result = computePillarSubtotals(
      grid,
      'expense',
      mkCollapsedSet('parent'),
    );
    expect(result.planned).toEqual([999]);
    expect(result.actualRealized).toEqual([888]);
  });

  it('handles deep nesting and mixed collapse states', () => {
    const grid = mkGrid(2026, ['2026-01'], {
      '2026-01': [
        mkNode('a', {
          isLeaf: false,
          pillar: 'expense',
          planned: 100,
          actualRealized: 100,
          childIds: ['b'],
        }),
        mkNode('b', {
          parentId: 'a',
          isLeaf: false,
          pillar: 'expense',
          planned: 70,
          actualRealized: 70,
          childIds: ['c'],
        }),
        mkNode('c', {
          parentId: 'b',
          planned: 30,
          actualRealized: 30,
        }),
      ],
    });

    // All expanded: only the real leaf (c) is counted.
    const expanded = computePillarSubtotals(grid, 'expense', mkCollapsedSet());
    expect(expanded.planned).toEqual([30]);
    expect(expanded.actualRealized).toEqual([30]);

    // Top collapsed: the collapsed parent's own aggregate is used.
    const collapsedTop = computePillarSubtotals(grid, 'expense', mkCollapsedSet('a'));
    expect(collapsedTop.planned).toEqual([100]);
    expect(collapsedTop.actualRealized).toEqual([100]);

    // Mid collapsed: a is expanded (skipped), b is collapsed
    // (its aggregate used), c stays hidden.
    const collapsedMid = computePillarSubtotals(grid, 'expense', mkCollapsedSet('b'));
    expect(collapsedMid.planned).toEqual([70]);
    expect(collapsedMid.actualRealized).toEqual([70]);
  });

  it('treats a parent whose own parent is outside the tree as a root', () => {
    const grid = mkGrid(2026, ['2026-01'], {
      '2026-01': [
        mkNode('orphan', {
          parentId: 'missing',
          pillar: 'expense',
          planned: 25,
          actualRealized: 20,
        }),
      ],
    });
    const result = computePillarSubtotals(grid, 'expense', mkCollapsedSet());
    expect(result.planned).toEqual([25]);
    expect(result.actualRealized).toEqual([20]);
  });

  it('matches the legacy YearGridView SubtotalCells algorithm', () => {
    const grid = mkGrid(2026, ['2026-01', '2026-02'], {
      '2026-01': [
        mkNode('parent', {
          isLeaf: false,
          pillar: 'expense',
          planned: 200,
          actualRealized: 180,
          childIds: ['c1', 'c2'],
        }),
        mkNode('c1', { parentId: 'parent', planned: 80, actualRealized: 70 }),
        mkNode('c2', { parentId: 'parent', planned: 120, actualRealized: 110 }),
        mkNode('inc', { pillar: 'income', planned: 500, actualRealized: 450 }),
      ],
      '2026-02': [
        mkNode('leaf', { planned: 60, actualRealized: 55 }),
      ],
    });

    const legacyExpanded = legacyYearGridViewSubtotals(
      grid,
      'expense',
      new Set(),
    );
    const legacyCollapsed = legacyYearGridViewSubtotals(
      grid,
      'expense',
      new Set(['parent']),
    );

    const sharedExpanded = computePillarSubtotals(grid, 'expense', mkCollapsedSet());
    const sharedCollapsed = computePillarSubtotals(
      grid,
      'expense',
      mkCollapsedSet('parent'),
    );

    expect(sharedExpanded.planned).toEqual(legacyExpanded);
    expect(sharedCollapsed.planned).toEqual(legacyCollapsed);
    expect(sharedExpanded.yearPlanned).toEqual(
      legacyExpanded.reduce((a, b) => a + b, 0),
    );
  });

  it('matches the legacy PlanningYearGrid PillarSubtotalCells algorithm', () => {
    const grid = mkGrid(2026, ['2026-01', '2026-02'], {
      '2026-01': [
        mkNode('parent', {
          isLeaf: false,
          pillar: 'expense',
          planned: 200,
          actualRealized: 180,
          childIds: ['c1', 'c2'],
        }),
        mkNode('c1', { parentId: 'parent', planned: 80, actualRealized: 70 }),
        mkNode('c2', { parentId: 'parent', planned: 120, actualRealized: 110 }),
        mkNode('inc', { pillar: 'income', planned: 500, actualRealized: 450 }),
      ],
      '2026-02': [
        mkNode('leaf', { planned: 60, actualRealized: 55 }),
      ],
    });

    const legacyExpanded = legacyPlanningYearGridSubtotals(
      grid,
      'expense',
      new Set(),
    );
    const legacyCollapsed = legacyPlanningYearGridSubtotals(
      grid,
      'expense',
      new Set(['parent']),
    );

    const sharedExpanded = computePillarSubtotals(grid, 'expense', mkCollapsedSet());
    const sharedCollapsed = computePillarSubtotals(
      grid,
      'expense',
      mkCollapsedSet('parent'),
    );

    expect(sharedExpanded.planned).toEqual(legacyExpanded.planned);
    expect(sharedExpanded.actualRealized).toEqual(
      legacyExpanded.actualRealized,
    );
    expect(sharedCollapsed.planned).toEqual(legacyCollapsed.planned);
    expect(sharedCollapsed.actualRealized).toEqual(
      legacyCollapsed.actualRealized,
    );
  });

  it('produces the same subtotals for a typed Id set as for a string set baseline', () => {
    const grid = mkGrid(2026, ['2026-01'], {
      '2026-01': [
        mkNode('parent', {
          isLeaf: false,
          pillar: 'expense',
          planned: 999,
          actualRealized: 888,
          childIds: ['child1'],
        }),
        mkNode('child1', {
          parentId: 'parent',
          planned: 10,
          actualRealized: 5,
        }),
      ],
    });

    const typedCollapsed = mkCollapsedSet('parent');
    const stringCollapsed = new Set(['parent']);

    const typedResult = computePillarSubtotals(grid, 'expense', typedCollapsed);
    // Intentionally cast the string-set baseline so the test proves the
    // typed API accepts the same runtime values the legacy code used.
    const stringResult = computePillarSubtotals(
      grid,
      'expense',
      stringCollapsed as unknown as ReadonlySet<Id<'finance_categories'>>,
    );

    expect(typedResult).toEqual(stringResult);
  });
});
