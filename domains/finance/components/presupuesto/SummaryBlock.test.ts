/// <reference types="vite/client" />

import { describe, expect, it } from 'vitest';

import type {
  BudgetTree,
  BudgetTreeNode,
} from '../../hooks/useBudgetTree';
import type { BudgetYearGrid } from '../../hooks/useBudgetYearGrid';
import { computePillarYearTotals } from './yearGridSummary';

function makeNode(args: {
  id: string;
  name: string;
  pillar: 'income' | 'expense' | 'savings' | 'investment' | undefined;
  planned: number;
  isContainer?: boolean;
}): BudgetTreeNode {
  return {
    categoryId: args.id,
    parentId: undefined,
    name: args.name,
    color: undefined,
    icon: undefined,
    isLeaf: true,
    pillar: args.pillar,
    planned: args.planned,
    realized: 0,
    childIds: [],
    isContainer: args.isContainer ?? false,
  };
}

function makeGrid(
  months: string[],
  perMonthNodes: BudgetTreeNode[][],
): BudgetYearGrid {
  const byMonth: Record<string, BudgetTree> = {};
  for (let i = 0; i < months.length; i += 1) {
    const nodes = perMonthNodes[i] ?? [];
    const byCategoryId: Record<string, BudgetTreeNode> = {};
    for (const n of nodes) byCategoryId[n.categoryId] = n;
    byMonth[months[i]] = {
      monthKey: months[i],
      today: '2026-06-15',
      nodes,
      byCategoryId,
      incomeCategoryIds: [],
      expenseCategoryIds: [],
      isEmpty: false,
    };
  }
  return {
    year: 2026,
    today: '2026-06-15',
    months,
    byMonth,
  };
}

describe('computePillarYearTotals (year-grid summary formulas)', () => {
  it('returns all zeros for an empty grid', () => {
    const grid = makeGrid(['2026-01', '2026-02'], [[], []]);
    const totals = computePillarYearTotals(grid);
    expect(totals).toEqual({
      income: 0,
      expense: 0,
      savings: 0,
      investment: 0,
    });
  });

  it('sums planned across months for each pillar', () => {
    // Two months: Jan has +1000 income, +500 expense. Feb
    // has +2000 income, +800 expense. Totals: 3000 / 1300.
    const grid = makeGrid(
      ['2026-01', '2026-02'],
      [
        [
          makeNode({ id: 'i1', name: 'Nomina', pillar: 'income', planned: 1000 }),
          makeNode({ id: 'e1', name: 'Gasolina', pillar: 'expense', planned: 500 }),
        ],
        [
          makeNode({ id: 'i1', name: 'Nomina', pillar: 'income', planned: 2000 }),
          makeNode({ id: 'e1', name: 'Gasolina', pillar: 'expense', planned: 800 }),
        ],
      ],
    );
    const totals = computePillarYearTotals(grid);
    expect(totals.income).toBe(3000);
    expect(totals.expense).toBe(1300);
    expect(totals.savings).toBe(0);
    expect(totals.investment).toBe(0);
  });

  it('includes one_month rules in the totals (covers fixed cost on a single month)', () => {
    // A one_month rule for "Alquiler" at 800 in 2026-03.
    // This is a real, fixed cost for that one month.
    // The formula includes one_month in the totals.
    const grid = makeGrid(
      ['2026-03'],
      [
        [
          makeNode({ id: 'e1', name: 'Alquiler', pillar: 'expense', planned: 800 }),
        ],
      ],
    );
    const totals = computePillarYearTotals(grid);
    expect(totals.expense).toBe(800);
  });

  it('excludes container nodes from the totals (organizational parents only)', () => {
    // `Gastos` is a container with planned=500 (a bug —
    // containers should have planned=0, but the engine
    // never sets it; a defensive test). Even so, the
    // formula skips containers.
    const grid = makeGrid(
      ['2026-01'],
      [
        [
          makeNode({
            id: 'g1',
            name: 'Gastos',
            pillar: 'expense',
            planned: 500,
            isContainer: true,
          }),
          makeNode({
            id: 'e1',
            name: 'Real',
            pillar: 'expense',
            planned: 100,
          }),
        ],
      ],
    );
    const totals = computePillarYearTotals(grid);
    expect(totals.expense).toBe(100);
  });

  it('skips nodes with no pillar (unclassified) without crashing', () => {
    const grid = makeGrid(
      ['2026-01'],
      [
        [
          makeNode({ id: 'x', name: 'Mystery', pillar: undefined, planned: 999 }),
          makeNode({ id: 'i1', name: 'Nomina', pillar: 'income', planned: 1000 }),
        ],
      ],
    );
    const totals = computePillarYearTotals(grid);
    expect(totals.income).toBe(1000);
    expect(totals.expense).toBe(0);
    expect(totals.savings).toBe(0);
  });
});
