// ── Year-grid summary formulas ──────────────────────────────────────────────
//
// Pure functions for the Year Budget Grid View's top-level
// summary block. The 5 rows (Ingresos / Ahorro / Total estable
// / Préstamos / Sobra) are derived from the engine's per-month
// tree (one tree per month of the year). The component is a
// thin presentation layer over these formulas — kept separate
// so the math is unit-testable without rendering React.

import type {
  BudgetYearGrid,
} from '../../hooks/useBudgetYearGrid';

export type PillarYearTotal = {
  income: number;
  expense: number;
  savings: number;
  investment: number;
};

/**
 * Per-pillar year totals: sum of `node.planned` for every
 * non-container node whose `pillar` matches, summed across
 * the 12 months.
 *
 * Includes `kind: "one_month"` rules (they're real planned
 * amounts for that month) and excludes `kind: "goal"` rules
 * (those are scoped to savings/investment, not expenses).
 */
export function computePillarYearTotals(grid: BudgetYearGrid): PillarYearTotal {
  const totals: PillarYearTotal = {
    income: 0,
    expense: 0,
    savings: 0,
    investment: 0,
  };
  for (const m of grid.months) {
    const tree = grid.byMonth[m];
    if (!tree) continue;
    for (const n of tree.nodes) {
      if (n.isContainer) continue;
      if (n.pillar === 'income') totals.income += n.planned;
      else if (n.pillar === 'expense') totals.expense += n.planned;
      else if (n.pillar === 'savings') totals.savings += n.planned;
      else if (n.pillar === 'investment') totals.investment += n.planned;
    }
  }
  return totals;
}
