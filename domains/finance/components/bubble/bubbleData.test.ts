/// <reference types="vite/client" />

import { describe, expect, it } from 'vitest';

import type { BudgetTree, BudgetTreeNode } from '../../hooks/useBudgetTree';
import {
  computeLeafROverridesByPillar,
  dataNodesInPillar,
  getIncomeAnchorNode,
  getIncomeLevelPeers,
  getRootLevelPeers,
  INGRESOS_ANCHOR_CATEGORY_ID,
} from './bubbleData';

// ── Test fixtures ─────────────────────────────────────────────────────────
//
// The canonical "alquiler" mixed-pillar scenario from the user
// report:
//
// - alquiler is classified as 'income' by its rule (the +450
//   Alquiler Mensual pending rule), but also has expense tx
//   (-5 on 20 JUN, -5 on 21 JUN) and an income tx (+50 on 13
//   JUN). So it's a "mixed-pillar" node: classified as income,
//   but with both income and expense tx.
//
// - coche is a self-aggregated leaf (own tx + children), so it
//   appears as a peer at the root but its children don't.
//
// - Casa is a real leaf (with child Suministros) — actually
//   self-aggregated too. Both are pillar-expense.

function makeNode(args: {
  id: string;
  name: string;
  pillar?: BudgetTreeNode['pillar'];
  parentId?: string;
  childIds?: string[];
  planned?: number;
  realized?: number;
  isContainer?: boolean;
}): BudgetTreeNode {
  return {
    categoryId: args.id,
    parentId: args.parentId,
    name: args.name,
    color: undefined,
    icon: undefined,
    isLeaf: (args.childIds ?? []).length === 0,
    pillar: args.pillar,
    planned: args.planned ?? 0,
    realized: args.realized ?? 0,
    childIds: args.childIds ?? [],
    isContainer: args.isContainer ?? false,
  };
}

function makeTree(overrides: {
  nodes: BudgetTreeNode[];
  incomeCategoryIds?: string[];
  expenseCategoryIds?: string[];
}): BudgetTree {
  const byCategoryId: Record<string, BudgetTreeNode> = {};
  for (const n of overrides.nodes) byCategoryId[n.categoryId] = n;
  return {
    monthKey: '2026-06',
    today: '2026-06-21',
    nodes: overrides.nodes,
    byCategoryId,
    incomeCategoryIds: overrides.incomeCategoryIds ?? [],
    expenseCategoryIds: overrides.expenseCategoryIds ?? [],
  };
}

// The user-reported fixture: the bubble view was missing
// "alquiler" from the expense peer set. The flat pillar view
// shows it correctly because it uses `tree.expenseCategoryIds`.
function makeAlquilerTree(): BudgetTree {
  const gastos = makeNode({
    id: 'gastos',
    name: 'Gastos',
    childIds: ['coche', 'nomina', 'alquiler', 'casa', 'suministros'],
    isContainer: true,
  });
  const ingresos = makeNode({
    id: 'ingresos',
    name: 'Ingresos',
    childIds: ['nomina', 'alquiler'],
    isContainer: true,
  });
  const coche = makeNode({
    id: 'coche',
    name: 'coche',
    pillar: 'expense',
    parentId: 'gastos',
    childIds: ['gasolina', 'impuestoCoche'],
    planned: 70,
    realized: -55,
  });
  const gasolina = makeNode({
    id: 'gasolina',
    name: 'Gasolina',
    pillar: 'expense',
    parentId: 'coche',
    planned: 40,
    realized: -50,
  });
  const impuestoCoche = makeNode({
    id: 'impuestoCoche',
    name: 'Impuesto coche',
    pillar: 'expense',
    parentId: 'coche',
    planned: 30,
    realized: 0,
  });
  const nomina = makeNode({
    id: 'nomina',
    name: 'Nómina',
    pillar: 'income',
    parentId: 'gastos',
    planned: 3200,
    realized: 3200,
  });
  // The mixed-pillar bug under test: alquiler's rule is income
  // (+450 pending) so the engine classifies it as 'income', but
  // it also has expense tx. The expense peer set MUST include
  // it because it has expense tx, even though n.pillar is
  // 'income'.
  const alquiler = makeNode({
    id: 'alquiler',
    name: 'Alquiler',
    pillar: 'income',
    parentId: 'gastos',
    planned: 450,
    realized: 45, // engine's per-node aggregate: +50 income − 5 expense (most recent)
  });
  const casa = makeNode({
    id: 'casa',
    name: 'Casa',
    pillar: 'expense',
    parentId: 'gastos',
    childIds: ['suministros'],
    planned: 300,
    realized: -150,
  });
  const suministros = makeNode({
    id: 'suministros',
    name: 'Suministros',
    pillar: 'expense',
    parentId: 'casa',
    planned: 100,
    realized: -100,
  });
  return makeTree({
    nodes: [gastos, ingresos, coche, gasolina, impuestoCoche, nomina, alquiler, casa, suministros],
    // Engine's set: includes both nomina (income tx) and
    // alquiler (mixed-pillar — has income tx and expense tx).
    incomeCategoryIds: ['nomina', 'alquiler'],
    // Engine's set: includes coche + children, alquiler
    // (mixed-pillar — has expense tx), casa, suministros.
    expenseCategoryIds: ['coche', 'gasolina', 'impuestoCoche', 'alquiler', 'casa', 'suministros'],
  });
}

// Tx and recurring data matching the user-reported scenario:
// - nomina: +3200 pending income rule
// - alquiler: +450 pending income rule, +50 income tx on
//   13 JUN, -5 expense tx on 20 JUN, -5 expense tx on 21 JUN
// - coche / gasolina / impuestoCoche: no own tx in this
//   fixture (the user's real data has some, but the bug is
//   about alquiler, not coche)
const ALQUILER_TXS: any[] = [
  { amount: 50, kind: 'income', dayKey: '2026-06-13', categoryId: 'alquiler' },
  { amount: 5, kind: 'expense', dayKey: '2026-06-20', categoryId: 'alquiler' },
  { amount: 5, kind: 'expense', dayKey: '2026-06-21', categoryId: 'alquiler' },
];

const ALQUILER_RECURRING: any = {
  recurring: [
    {
      recurringId: 'nomina-rule',
      amount: 3200,
      kind: 'income',
      categoryId: 'nomina',
      actualAmount: 0,
    },
    {
      recurringId: 'alquiler-rule',
      amount: 450,
      kind: 'income',
      categoryId: 'alquiler',
      actualAmount: 0,
    },
  ],
};

const EMPTY_TXS: any[] = [];
const EMPTY_RECURRING: any = { recurring: [] };

// ── dataNodesInPillar ─────────────────────────────────────────────────────

describe('dataNodesInPillar', () => {
  it('with categoryIds: includes mixed-pillar categories (alquiler in expense set)', () => {
    // The user-reported bug. With the new `categoryIds`
    // parameter, the filter checks `categoryIds.includes(id)`
    // instead of `n.pillar === pillar`. Alquiler is in
    // `tree.expenseCategoryIds` (because it has expense tx), so
    // it appears in the expense peer set.
    const tree = makeAlquilerTree();
    const nodes = dataNodesInPillar(tree, 'expense', tree.expenseCategoryIds);
    const ids = nodes.map((n) => n.categoryId);
    expect(ids).toContain('alquiler');
  });

  it('without categoryIds: excludes mixed-pillar categories (regression guard)', () => {
    // The old behavior — kept as an opt-in for callers that
    // explicitly want the strict "n.pillar === pillar" filter
    // (currently no caller does, but the parameter is
    // optional, not removed).
    const tree = makeAlquilerTree();
    const nodes = dataNodesInPillar(tree, 'expense');
    const ids = nodes.map((n) => n.categoryId);
    expect(ids).not.toContain('alquiler');
    expect(ids).not.toContain('nomina');
  });

  it('with categoryIds for income: includes alquiler (mixed-pillar)', () => {
    const tree = makeAlquilerTree();
    const nodes = dataNodesInPillar(tree, 'income', tree.incomeCategoryIds);
    const ids = nodes.map((n) => n.categoryId).sort();
    expect(ids).toEqual(['alquiler', 'nomina']);
  });

  it('excludes containers', () => {
    const tree = makeAlquilerTree();
    const nodes = dataNodesInPillar(tree, 'expense', tree.expenseCategoryIds);
    const ids = nodes.map((n) => n.categoryId);
    expect(ids).not.toContain('gastos');
    expect(ids).not.toContain('ingresos');
  });

  it('excludes children of self-aggregated leaves (gasolina, impuestoCoche)', () => {
    // The children of coche (gasolina, impuestoCoche) are NOT
    // surfaced as peers at the root — they live under coche's
    // drill-in view, reached by tapping the coche peer.
    const tree = makeAlquilerTree();
    const nodes = dataNodesInPillar(tree, 'expense', tree.expenseCategoryIds);
    const ids = nodes.map((n) => n.categoryId);
    expect(ids).not.toContain('gasolina');
    expect(ids).not.toContain('impuestoCoche');
    expect(ids).toContain('coche');
  });

  it('for savings/investment, uses n.pillar (no mixed-pillar handling)', () => {
    const tree = makeAlquilerTree();
    const goal = makeNode({
      id: 'vacaciones',
      name: 'Vacaciones',
      pillar: 'savings',
      parentId: 'gastos',
      planned: 200,
      realized: 50,
    });
    const treeWithGoal = makeTree({
      nodes: [...tree.nodes, goal],
      incomeCategoryIds: tree.incomeCategoryIds,
      expenseCategoryIds: tree.expenseCategoryIds,
    });
    const nodes = dataNodesInPillar(treeWithGoal, 'savings');
    expect(nodes.map((n) => n.categoryId)).toEqual(['vacaciones']);
  });
});

// ── computeLeafROverridesByPillar ─────────────────────────────────────────

describe('computeLeafROverridesByPillar', () => {
  it('returns the income R for a mixed-pillar category (alquiler: +500)', () => {
    // +450 pending rule + +50 tx = +500.
    const tree = makeAlquilerTree();
    const result = computeLeafROverridesByPillar(tree, ALQUILER_TXS, ALQUILER_RECURRING);
    expect(result.income['alquiler']).toBe(500);
  });

  it('returns the expense R for a mixed-pillar category (alquiler: -10)', () => {
    // -5 + -5 = -10. (Engine's per-node realized is +45 because
    // it's the SIGNED sum across pillars; the per-pillar
    // override gives the matching side for the list.)
    const tree = makeAlquilerTree();
    const result = computeLeafROverridesByPillar(tree, ALQUILER_TXS, ALQUILER_RECURRING);
    expect(result.expense['alquiler']).toBe(-10);
  });

  it('returns the income R for a real income leaf (nomina: 0 with no recurrings)', () => {
    // With empty transactions and recurrings, nomina's income R
    // is 0 (no income items to sum). The expense map does NOT
    // have an entry for nomina — it's not in
    // `expenseCategoryIds` (nomina has no expense items), so
    // the per-pillar function never walks it. `undefined` is
    // the correct value here.
    const tree = makeAlquilerTree();
    const result = computeLeafROverridesByPillar(tree, EMPTY_TXS, EMPTY_RECURRING);
    expect(result.income['nomina']).toBe(0);
    expect(result.expense['nomina']).toBeUndefined();
  });

  it('returns the income R for nomina with a +3200 pending rule', () => {
    // Simulate the +3200 pending rule that the user has for
    // nomina in their data.
    const tree = makeAlquilerTree();
    const result = computeLeafROverridesByPillar(tree, ALQUILER_TXS, ALQUILER_RECURRING);
    expect(result.income['nomina']).toBe(3200);
  });

  it('returns 0 for categories in expenseCategoryIds but not in the per-pillar filter', () => {
    // coche has its own tx + children's tx. The per-pillar
    // override for 'expense' computes coche's expense R via
    // `computeRealizedForCategoryPillar`, which only considers
    // direct tx of coche itself (not the descendants). For
    // the leaf-bubble display, this is overridden by the
    // engine R (via `applyLeafROverride` for self-aggregated
    // leaves), so the override value is rarely the displayed
    // value — but the function still returns it.
    const tree = makeAlquilerTree();
    const result = computeLeafROverridesByPillar(tree, ALQUILER_TXS, ALQUILER_RECURRING);
    // coche has no direct expense tx in this fixture (only
    // children), so the per-pillar override returns 0.
    expect(result.expense['coche']).toBe(0);
  });
});

// ── getRootLevelPeers ─────────────────────────────────────────────────────

describe('getRootLevelPeers (root level)', () => {
  it('includes the mixed-pillar category alquiler in the expense rest set', () => {
    // The user-reported bug. The rest set MUST include
    // alquiler with the per-pillar expense R override (-10).
    const tree = makeAlquilerTree();
    const overrides = computeLeafROverridesByPillar(tree, ALQUILER_TXS, ALQUILER_RECURRING);
    const { rest } = getRootLevelPeers(tree, overrides);
    const alquiler = rest.find((b) => b.id === 'alquiler');
    expect(alquiler).toBeDefined();
    expect(alquiler?.R).toBe(-10);
  });

  it('does NOT include children of self-aggregated leaves (gasolina, impuestoCoche)', () => {
    const tree = makeAlquilerTree();
    const overrides = computeLeafROverridesByPillar(tree, ALQUILER_TXS, ALQUILER_RECURRING);
    const { rest } = getRootLevelPeers(tree, overrides);
    const ids = rest.map((b) => b.id);
    expect(ids).not.toContain('gasolina');
    expect(ids).not.toContain('impuestoCoche');
  });

  it('does NOT include the Ingresos container or its children (incomes go via the drill-in)', () => {
    // Income categories (nomina, alquiler) appear at the income
    // level (drilled from the Ingresos center), not as expense
    // peers. The root rest set is for the EXPENSE pillar.
    const tree = makeAlquilerTree();
    const overrides = computeLeafROverridesByPillar(tree, ALQUILER_TXS, ALQUILER_RECURRING);
    const { rest } = getRootLevelPeers(tree, overrides);
    const ids = rest.map((b) => b.id);
    // The rest set mixes the user's expense peers. Note that
    // alquiler IS in the expense set (mixed-pillar). Nomina
    // is income-only, so it's NOT in the expense set.
    expect(ids).toContain('alquiler');
    expect(ids).toContain('coche');
    expect(ids).toContain('casa');
    expect(ids).not.toContain('nomina');
  });

  it('sorts the rest set by sizeAmount descending (largest first)', () => {
    const tree = makeAlquilerTree();
    const overrides = computeLeafROverridesByPillar(tree, ALQUILER_TXS, ALQUILER_RECURRING);
    const { rest } = getRootLevelPeers(tree, overrides);
    // alquiler has sizeAmount = max(450, 10, 1) = 450; coche = 70;
    // casa = 300. So the order should be alquiler (450),
    // casa (300), coche (70). coche has hasChildren=true so
    // applyBubbleLeafROverride doesn't override its R, but
    // its sizeAmount is computed from its own P/R (70, -55).
    const sizes = rest.map((b) => b.sizeAmount ?? b.P);
    expect(sizes).toEqual([...sizes].sort((a, b) => b - a));
    // First should be the largest (alquiler or casa).
    expect(sizes[0]).toBe(450);
  });

  it('returns no pinned slots when there are no savings/investment nodes', () => {
    const tree = makeAlquilerTree();
    const overrides = computeLeafROverridesByPillar(tree, ALQUILER_TXS, ALQUILER_RECURRING);
    const { pinned } = getRootLevelPeers(tree, overrides);
    expect(pinned).toEqual([]);
  });

  it('returns a pinned slot for savings goals', () => {
    const tree = makeAlquilerTree();
    const goal = makeNode({
      id: 'vacaciones',
      name: 'Vacaciones',
      pillar: 'savings',
      parentId: 'gastos',
      planned: 200,
      realized: 50,
    });
    const treeWithGoal = makeTree({
      nodes: [...tree.nodes, goal],
      incomeCategoryIds: tree.incomeCategoryIds,
      expenseCategoryIds: tree.expenseCategoryIds,
    });
    const overrides = computeLeafROverridesByPillar(treeWithGoal, ALQUILER_TXS, ALQUILER_RECURRING);
    const { pinned } = getRootLevelPeers(treeWithGoal, overrides);
    expect(pinned.map((b) => b.id)).toContain('__pinned_savings__');
    expect(pinned[0]?.pinnedSlot).toBe('savings');
  });
});

// ── getIncomeAnchorNode ───────────────────────────────────────────────────

describe('getIncomeAnchorNode (synthetic Ingresos anchor)', () => {
  it('produces a node with the synthetic categoryId and the income categories as childIds', () => {
    const tree = makeAlquilerTree();
    const anchor = getIncomeAnchorNode(tree, 3650, 3730, 'Ingresos');
    expect(anchor.categoryId).toBe(INGRESOS_ANCHOR_CATEGORY_ID);
    expect(anchor.pillar).toBe('income');
    expect(anchor.childIds).toEqual(tree.incomeCategoryIds);
    expect(anchor.isContainer).toBe(true);
    expect(anchor.planned).toBe(3650);
    expect(anchor.realized).toBe(3730);
  });

  it('exported sentinel id matches the anchor\'s categoryId', () => {
    // Defensive: the canvas and the bubble view use this
    // sentinel to detect the income level. If it ever drifts
    // from the anchor's actual id, the drill-in would silently
    // break.
    const tree = makeAlquilerTree();
    const anchor = getIncomeAnchorNode(tree, 0, 0, 'Ingresos');
    expect(anchor.categoryId).toBe(INGRESOS_ANCHOR_CATEGORY_ID);
  });
});

// ── getIncomeLevelPeers ───────────────────────────────────────────────────

describe('getIncomeLevelPeers (income level)', () => {
  it('returns the income categories (nomina, alquiler) as peers', () => {
    const tree = makeAlquilerTree();
    const overrides = computeLeafROverridesByPillar(tree, ALQUILER_TXS, ALQUILER_RECURRING);
    const peers = getIncomeLevelPeers(tree, overrides);
    const ids = peers.map((b) => b.id).sort();
    expect(ids).toEqual(['alquiler', 'nomina']);
  });

  it('applies the income R override (alquiler: +500, not -10)', () => {
    // The same node has different R values in the two peer
    // sets: -10 in the expense root peers, +500 in the income
    // level peers. This is what makes the two views show the
    // matching side for mixed-pillar categories.
    const tree = makeAlquilerTree();
    const overrides = computeLeafROverridesByPillar(tree, ALQUILER_TXS, ALQUILER_RECURRING);
    const peers = getIncomeLevelPeers(tree, overrides);
    const alquiler = peers.find((b) => b.id === 'alquiler');
    expect(alquiler?.R).toBe(500);
  });

  it('does NOT include expense-only categories', () => {
    const tree = makeAlquilerTree();
    const overrides = computeLeafROverridesByPillar(tree, ALQUILER_TXS, ALQUILER_RECURRING);
    const peers = getIncomeLevelPeers(tree, overrides);
    const ids = peers.map((b) => b.id);
    expect(ids).not.toContain('coche');
    expect(ids).not.toContain('casa');
    expect(ids).not.toContain('gasolina');
  });

  it('returns an empty array when there are no income categories', () => {
    const tree = makeTree({
      nodes: [
        makeNode({
          id: 'gastos',
          name: 'Gastos',
          isContainer: true,
          childIds: ['coche'],
        }),
        makeNode({
          id: 'coche',
          name: 'coche',
          pillar: 'expense',
          parentId: 'gastos',
          planned: 50,
          realized: -30,
        }),
      ],
      expenseCategoryIds: ['coche'],
    });
    const overrides = computeLeafROverridesByPillar(tree, EMPTY_TXS, EMPTY_RECURRING);
    const peers = getIncomeLevelPeers(tree, overrides);
    expect(peers).toEqual([]);
  });
});
