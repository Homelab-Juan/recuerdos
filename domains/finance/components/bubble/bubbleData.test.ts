/// <reference types="vite/client" />

import { describe, expect, it } from 'vitest';

import type { BudgetTree, BudgetTreeNode } from '../../hooks/useBudgetTree';
import {
  computeLeafROverridesByPillar,
  dataNodesInPillar,
  getDrillInChildNodes,
  getIncomeAnchorNode,
  getIncomeLevelPeers,
  getLeafPopupState,
  getListPillar,
  getRootLevelPeers,
  INGRESOS_ANCHOR_CATEGORY_ID,
  type PillarKind,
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
  byPillar?: BudgetTreeNode['byPillar'];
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
    byPillar: args.byPillar,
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
    isEmpty: false,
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
    // Empty container: in the real engine, `childIds` is built from
    // children's `parentIds` (bidirectional), so a pure-income parent
    // wouldn't claim expense-classified children. The test fixture's
    // nomina/alquiler point to `gastos` (their real parent) — `ingresos`
    // here is just an empty top-level container that should not surface
    // in either root list.
    childIds: [],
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

// The Calderon mixed-pillar parent scenario from the
// presupuesto-bubble bug report:
//
// - calderon (pure container, no own data) → children:
//     - hipotecaCuenca (expense, -210.92 recurring)
//     - alquilerCuenca (income, +450 recurring)
// - coche (pure container, no own data) → child:
//     - prestamoCoche (expense, -232.11 recurring)
// - nominaJ (top-level income leaf, +3175.34 recurring)
//
// The bug-report's two symptoms roster here:
//  - Bug 1: hipotecaCuenca / alquilerCuenca / prestamoCoche
//    rendered as flat top-level siblings (was: children of
//    isContainer parents got promoted to root). After the
//    nesting fix, calderon + coche surface at root (drillable),
//    and their children nest under the drill.
//  - Bug 2 (income P): nominaJ must contribute its recurring
//    amount to P (server-side fix in budgetTree.ts — covered by
//    the engine tests, not here).
function makeCalderonTree(): BudgetTree {
  const calderon = makeNode({
    id: 'calderon',
    name: 'Calderon',
    isContainer: true,
    childIds: ['hipotecaCuenca', 'alquilerCuenca'],
    // Engine output (post-byPillar): `planned`/`realized` remain the
    // SIGNED cross-pillar net (450 income − 210.92 expense = 239.08);
    // `byPillar` carries each pillar's side so the view layers can
    // scope a mixed-pillar parent to the browsed pillar.
    planned: 239.08,
    realized: 239.08,
    byPillar: {
      income: { planned: 450, realized: 450 },
      expense: { planned: -210.92, realized: -210.92 },
      savings: { planned: 0, realized: 0 },
      investment: { planned: 0, realized: 0 },
    },
  });
  const coche = makeNode({
    id: 'coche',
    name: 'Coche',
    isContainer: true,
    childIds: ['prestamoCoche'],
    // Pure-expense parent: engine net == expense-scoped, so
    // scoping leaves P/R unchanged.
    planned: -232.11,
    realized: -232.11,
    byPillar: {
      income: { planned: 0, realized: 0 },
      expense: { planned: -232.11, realized: -232.11 },
      savings: { planned: 0, realized: 0 },
      investment: { planned: 0, realized: 0 },
    },
  });
  const hipotecaCuenca = makeNode({
    id: 'hipotecaCuenca',
    name: 'Hipoteca Cuenca',
    pillar: 'expense',
    parentId: 'calderon',
    planned: -210.92,
    realized: -210.92,
  });
  const alquilerCuenca = makeNode({
    id: 'alquilerCuenca',
    name: 'Alquiler Cuenca',
    pillar: 'income',
    parentId: 'calderon',
    planned: 450,
    realized: 450,
  });
  const prestamoCoche = makeNode({
    id: 'prestamoCoche',
    name: 'Prestamo coche',
    pillar: 'expense',
    parentId: 'coche',
    planned: -232.11,
    realized: -232.11,
  });
  const nominaJ = makeNode({
    id: 'nominaJ',
    name: 'Nomina J',
    pillar: 'income',
    planned: 3175.34,
    realized: 3175.34,
  });
  return makeTree({
    nodes: [calderon, coche, hipotecaCuenca, alquilerCuenca, prestamoCoche, nominaJ],
    incomeCategoryIds: ['alquilerCuenca', 'nominaJ'],
    expenseCategoryIds: ['hipotecaCuenca', 'prestamoCoche'],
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

  it('with categoryIds: includes child of non-container parent (the Nomina bug)', () => {
    // Regression: Nómina (in incomeCategoryIds with a pending
    // recurring of 3100) didn't surface as an income-level peer
    // because its parent is NOT a container. With `categoryIds`,
    // the parent check is skipped.
    const tree = makeAlquilerTree();
    // Flip nominas parent to coche (a non-container) — this is
    // the scenario reported by the user.
    const nomina = tree.byCategoryId['nomina'];
    const nominaUnderCoche: BudgetTreeNode = { ...nomina, parentId: 'coche' };
    const modifiedTree = makeTree({
      nodes: tree.nodes.map((n) =>
        n.categoryId === 'nomina' ? nominaUnderCoche : n,
      ),
      incomeCategoryIds: tree.incomeCategoryIds,
      expenseCategoryIds: tree.expenseCategoryIds,
    });
    const nodes = dataNodesInPillar(modifiedTree, 'income', modifiedTree.incomeCategoryIds);
    const ids = nodes.map((n) => n.categoryId);
    expect(ids).toContain('nomina');
  });

  it('excludes containers', () => {
    const tree = makeAlquilerTree();
    const nodes = dataNodesInPillar(tree, 'expense', tree.expenseCategoryIds);
    const ids = nodes.map((n) => n.categoryId);
    expect(ids).not.toContain('gastos');
    expect(ids).not.toContain('ingresos');
  });

  it('with categoryIds: includes children of non-container parents (gasolina, impuestoCoche)', () => {
    // When `categoryIds` is provided (income/expense context),
    // the parent-container check is skipped so all matching
    // non-container nodes in the set are included as flat
    // peers. This fixes the "Nomina under non-container parent"
    // bug — the child surfaces even when its parent has own data.
    const tree = makeAlquilerTree();
    const nodes = dataNodesInPillar(tree, 'expense', tree.expenseCategoryIds);
    const ids = nodes.map((n) => n.categoryId);
    expect(ids).toContain('gasolina');
    expect(ids).toContain('impuestoCoche');
    expect(ids).toContain('coche');
  });

  it('for savings/investment without categoryIds: excludes children of non-container parents', () => {
    // Without `categoryIds`, the parent-container check remains
    // active to prevent double-counting in the aggregate
    // computation for the pinned savings/investment slots.
    const tree = makeAlquilerTree();
    const goal = makeNode({
      id: 'vacaciones',
      name: 'Vacaciones',
      pillar: 'savings',
      parentId: 'coche', // coche is NOT a container
      planned: 200,
      realized: 50,
    });
    const treeWithGoal = makeTree({
      nodes: [...tree.nodes, goal],
      incomeCategoryIds: tree.incomeCategoryIds,
      expenseCategoryIds: tree.expenseCategoryIds,
    });
    // Without categoryIds — parent-container check applies.
    // vacaciones is under coche (not a container) → excluded.
    expect(dataNodesInPillar(treeWithGoal, 'savings').map((n) => n.categoryId)).toEqual([]);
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

describe('getRootLevelPeers (root level — nesting model)', () => {
  it('surfaces a top-level pure-container parent (gastos) as a drillable peer', () => {
    // The new nesting model: a real top-level parent category (the
    // fixture models it as "gastos" with subcategory children) is
    // surfaced as a drillable peer at the root instead of having its
    // children promoted to siblings. Children (coche, casa, alquiler)
    // nest under the parent's drill-in, not at the root.
    const tree = makeAlquilerTree();
    const overrides = computeLeafROverridesByPillar(tree, ALQUILER_TXS, ALQUILER_RECURRING);
    const { rest } = getRootLevelPeers(tree, overrides);
    const ids = rest.map((b) => b.id);
    expect(ids).toContain('gastos');
    const gastos = rest.find((b) => b.id === 'gastos');
    expect(gastos?.hasChildren).toBe(true);
  });

  it('does NOT promote children of a top-level container to the root rest set', () => {
    // The bug-report's "flat nesting" symptom: coche / casa / alquiler
    // (children of the gastos container) used to render as flat
    // top-level sibling bubbles. After the nesting fix they nest under
    // gastos, reached by drilling into the gastos bubble.
    const tree = makeAlquilerTree();
    const overrides = computeLeafROverridesByPillar(tree, ALQUILER_TXS, ALQUILER_RECURRING);
    const { rest } = getRootLevelPeers(tree, overrides);
    const ids = rest.map((b) => b.id);
    expect(ids).not.toContain('coche');
    expect(ids).not.toContain('casa');
    expect(ids).not.toContain('alquiler');
    expect(ids).not.toContain('gasolina');
    expect(ids).not.toContain('suministros');
    expect(ids).not.toContain('nomina');
  });

  it('does NOT surface a top-level container with only income descendants (ingresos)', () => {
    // The expense root is the Gastos context — a top-level pure
    // container whose descendants are all income (the "ingresos"
    // container in the fixture) is NOT surfaced as an expense peer.
    // Its income children reach the user via the Ingresos anchor.
    const tree = makeAlquilerTree();
    const overrides = computeLeafROverridesByPillar(tree, ALQUILER_TXS, ALQUILER_RECURRING);
    const { rest } = getRootLevelPeers(tree, overrides);
    const ids = rest.map((b) => b.id);
    expect(ids).not.toContain('ingresos');
  });

  it('sorts the rest set by sizeAmount descending (gastos is the largest aggregate)', () => {
    const tree = makeAlquilerTree();
    const overrides = computeLeafROverridesByPillar(tree, ALQUILER_TXS, ALQUILER_RECURRING);
    const { rest } = getRootLevelPeers(tree, overrides);
    const sizes = rest.map((b) => b.sizeAmount ?? b.P);
    expect(sizes).toEqual([...sizes].sort((a, b) => b - a));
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

// ── getRootLevelPeers — Calderon parent nesting (bug-report fixture) ──────

describe('getRootLevelPeers (Calderon mixed-pillar parent)', () => {
  it('surfaces calderon and coche as drillable parents at the expense root', () => {
    const tree = makeCalderonTree();
    const overrides = computeLeafROverridesByPillar(tree, EMPTY_TXS, EMPTY_RECURRING);
    const { rest } = getRootLevelPeers(tree, overrides);
    const ids = rest.map((b) => b.id).sort();
    expect(ids).toEqual(['calderon', 'coche']);
    const calderon = rest.find((b) => b.id === 'calderon');
    expect(calderon?.hasChildren).toBe(true);
    const coche = rest.find((b) => b.id === 'coche');
    expect(coche?.hasChildren).toBe(true);
  });

  it('does NOT surface the subcategory children (hipotecaCuenca, prestamoCoche) at the root', () => {
    const tree = makeCalderonTree();
    const overrides = computeLeafROverridesByPillar(tree, EMPTY_TXS, EMPTY_RECURRING);
    const { rest } = getRootLevelPeers(tree, overrides);
    const ids = rest.map((b) => b.id);
    expect(ids).not.toContain('hipotecaCuenca');
    expect(ids).not.toContain('alquilerCuenca');
    expect(ids).not.toContain('prestamoCoche');
    // nominaJ is income-only — not in the expense root, reachable
    // via the Ingresos anchor's income drill.
    expect(ids).not.toContain('nominaJ');
  });

  it('scopes the outer bubble to the expense pillar (calderon shows -210.92, not the 239.08 income−expense net)', () => {
    // The user-reported bug: the outer bubble showed P/R = 405.87
    // (= 450 income − 44.13 expense) for Calderon because the engine
    // emitted only the signed cross-pillar sum. In an expense-scoped
    // context the outer bubble must show only the expense side.
    const tree = makeCalderonTree();
    const overrides = computeLeafROverridesByPillar(tree, EMPTY_TXS, EMPTY_RECURRING);
    const { rest } = getRootLevelPeers(tree, overrides);
    const calderon = rest.find((b) => b.id === 'calderon');
    expect(calderon).toBeDefined();
    expect(calderon?.P).toBeCloseTo(-210.92, 5);
    expect(calderon?.R).toBeCloseTo(-210.92, 5);
    // coche is a pure-expense parent — scoping leaves it unchanged.
    const coche = rest.find((b) => b.id === 'coche');
    expect(coche?.P).toBeCloseTo(-232.11, 5);
    expect(coche?.R).toBeCloseTo(-232.11, 5);
  });
});

// ── getDrillInChildNodes ──────────────────────────────────────────────────

describe('getDrillInChildNodes (drill-in pillar filter)', () => {
  it("drilling calderon with listPillar 'expense' shows only the expense child (hipotecaCuenca)", () => {
    // The user-approved pillar-isolation rule: Calderon's mixed
    // income child (alquilerCuenca) stays reachable via the
    // Ingresos anchor, NOT in Calderon's expense drill.
    const tree = makeCalderonTree();
    const calderon = tree.byCategoryId.calderon;
    const children = getDrillInChildNodes(tree, calderon, 'expense');
    expect(children.map((n) => n.categoryId)).toEqual(['hipotecaCuenca']);
  });

  it("drilling coche with listPillar 'expense' shows the single expense child (prestamoCoche)", () => {
    const tree = makeCalderonTree();
    const coche = tree.byCategoryId.coche;
    const children = getDrillInChildNodes(tree, coche, 'expense');
    expect(children.map((n) => n.categoryId)).toEqual(['prestamoCoche']);
  });

  it("drilling calderon with listPillar 'income' shows only the income child (alquilerCuenca)", () => {
    // Mirror case — the income side of the same mixed-pillar parent
    // surfaces via the Ingresos anchor, with the income R override.
    const tree = makeCalderonTree();
    const calderon = tree.byCategoryId.calderon;
    const children = getDrillInChildNodes(tree, calderon, 'income');
    expect(children.map((n) => n.categoryId)).toEqual(['alquilerCuenca']);
  });

  it("filters to n.pillar === listPillar for savings/investment", () => {
    // Savings/investment have no mixed-pillar issue; the filter
    // uses the strict pillar match.
    const parent = makeNode({
      id: 'goal-parent',
      name: 'Goals',
      pillar: 'savings',
      childIds: ['vacaciones', 'noMostrar'],
    });
    const vacaciones = makeNode({
      id: 'vacaciones',
      name: 'Vacaciones',
      pillar: 'savings',
      parentId: 'goal-parent',
    });
    const noMostrar = makeNode({
      id: 'noMostrar',
      name: 'No mostrar',
      pillar: 'expense',
      parentId: 'goal-parent',
    });
    const tree = makeTree({
      nodes: [parent, vacaciones, noMostrar],
      expenseCategoryIds: ['noMostrar'],
    });
    const children = getDrillInChildNodes(tree, parent, 'savings');
    expect(children.map((n) => n.categoryId)).toEqual(['vacaciones']);
  });
});

// ── getListPillar (drill pillar — mixed-parent case) ─────────────────────

describe('getListPillar (mixed-parent drill)', () => {
  it('returns "expense" for path=[calderon] regardless of calderon\'s classified pillar', () => {
    // The bug: a mixed-pillar parent like calderon surfaces in the
    // EXPENSE root (it has an expense descendant). Its engine-
    // assigned `pillar` is iteration-order dependent — could be
    // 'income' if alquilerCuenca (income) happens to walk first.
    // Using `active.pillar` would make the drill surface income
    // children instead of the expense child. The fix returns
    // 'expense' for any first-level drill reached from the root
    // (the Gastos context), regardless of the node's own pillar.
    const tree = makeCalderonTree();
    const calderon = tree.byCategoryId.calderon;
    // Force the ambiguous case: pretend the engine classified
    // calderon as 'income' (could happen with iteration order).
    const calderonAsIncome: BudgetTreeNode = {
      ...calderon,
      pillar: 'income',
    };
    expect(getListPillar([calderonAsIncome])).toBe('expense');
  });

  it('returns "expense" for path=[calderon] when calderon.pillar is undefined too', () => {
    const tree = makeCalderonTree();
    const calderon = { ...tree.byCategoryId.calderon, pillar: undefined };
    expect(getListPillar([calderon])).toBe('expense');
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

// ── getListPillar ─────────────────────────────────────────────────────────

describe('getListPillar (level pillar)', () => {
  it('returns "expense" at the root (the Gastos context)', () => {
    // The root is the Gastos view: expense categories are
    // surfaced as peers; the Ingresos center is a special
    // drillable anchor; Ahorros / Inversiones are pinned
    // synthetic slots. The "list" is the expenses pillar.
    expect(getListPillar([])).toBe('expense');
  });

  it('returns the anchor\'s pillar at the income level', () => {
    const tree = makeAlquilerTree();
    const anchor = getIncomeAnchorNode(tree, 3650, 3730, 'Ingresos');
    expect(getListPillar([anchor])).toBe('income');
  });

  it('returns the active node\'s pillar at a real-node drill-in level', () => {
    const tree = makeAlquilerTree();
    const coche = tree.byCategoryId.coche;
    expect(getListPillar([coche])).toBe('expense');
  });

  it('returns the deepest active\'s pillar at a multi-level drill', () => {
    const tree = makeAlquilerTree();
    const coche = tree.byCategoryId.coche;
    const gasolina = tree.byCategoryId.gasolina;
    expect(getListPillar([coche, gasolina])).toBe('expense');
  });

  it('falls back to "expense" when the active node has no pillar', () => {
    const orphan: BudgetTreeNode = {
      categoryId: 'orphan',
      parentId: undefined,
      name: 'Orphan',
      color: undefined,
      icon: undefined,
      isLeaf: true,
      pillar: undefined,
      planned: 0,
      realized: 0,
      childIds: [],
      isContainer: false,
    };
    expect(getListPillar([orphan])).toBe('expense');
  });
});

// ── getLeafPopupState ─────────────────────────────────────────────────────

describe('getLeafPopupState (leaf popup)', () => {
  // Build a BubbleNode-shaped alquiler (id, name, P=450, R=-10
  // via the expense override, color). Its classified pillar is
  // 'income' (the engine puts it there because of its rule),
  // but the listPillar at the root is 'expense'.
  function alquilerBubble() {
    return {
      id: 'alquiler',
      name: 'Alquiler',
      P: 450,
      R: -10,
      sizeAmount: 450,
      color: '#a89c89',
      hasChildren: false,
    };
  }
  function nominaBubble() {
    return {
      id: 'nomina',
      name: 'Nómina',
      P: 3200,
      R: 3200,
      sizeAmount: 3200,
      color: '#a89c89',
      hasChildren: false,
    };
  }

  it('uses the listPillar, NOT the peer\'s classified pillar (alquiler at the root)', () => {
    // THE FIX: at the root, listPillar is 'expense'. The
    // popup should use 'expense' (the list's pillar), NOT
    // 'income' (alquiler's classified pillar). Previously the
    // code used `leafNode?.pillar` = 'income', which made the
    // popup show the income transactions instead of the
    // expense ones.
    const state = getLeafPopupState(alquilerBubble(), 'expense');
    expect(state.aggregate).toBe(false);
    expect(state.pillar).toBe('expense');
    expect(state.categoryId).toBe('alquiler');
    expect(state.categoryName).toBe('Alquiler');
    expect(state.realized).toBe(-10);
    expect(state.planned).toBe(450);
  });

  it('still uses the listPillar for a mixed-pillar peer even when both pillars differ', () => {
    // alquiler is classified as 'income'; at the income
    // level the listPillar is 'income'. Same result here, but
    // exercises the path: listPillar is the source of truth,
    // not the peer.
    const state = getLeafPopupState(alquilerBubble(), 'income');
    expect(state.pillar).toBe('income');
  });

  it('uses the listPillar for an income-only peer at the income level', () => {
    // Nomina is income-only. At the income level, listPillar
    // is 'income'. The popup uses 'income' (same as before).
    const state = getLeafPopupState(nominaBubble(), 'income');
    expect(state.aggregate).toBe(false);
    expect(state.pillar).toBe('income');
    expect(state.categoryId).toBe('nomina');
    expect(state.realized).toBe(3200);
  });

  it('uses "savings" at a savings drill-in level', () => {
    // Defensive: listPillar can be 'savings' or 'investment'
    // too, not just 'expense' / 'income'. Verify the helper
    // passes through whatever the caller provides.
    const state = getLeafPopupState(nominaBubble(), 'savings');
    expect(state.pillar).toBe('savings');
  });

  it('does not mutate the input node', () => {
    const node = alquilerBubble();
    const original = { ...node };
    getLeafPopupState(node, 'expense');
    expect(node).toEqual(original);
  });
});

// ── User-data reproduction tests ─────────────────────────────────────────
//
// Exact replica of the user's data structure: one top-level income
// category "Nomina" with a 3100€ budget rule and a 3100€ pending
// recurring, no transactions with categoryId.

const USER_CATEGORY_ID = 'n57ff32ary1wq7f06070psnhxs8b195t';
const USER_NOMINA = makeNode({
  id: USER_CATEGORY_ID,
  name: 'Nomina',
  pillar: 'income',
  planned: 3100,
  realized: 3100,
});

function makeUserTree(): BudgetTree {
  return makeTree({
    nodes: [USER_NOMINA],
    incomeCategoryIds: [USER_CATEGORY_ID],
    expenseCategoryIds: [],
  });
}

describe('user-data reproduction (single Nomina category)', () => {
  it('income level peers include Nomina', () => {
    const tree = makeUserTree();
    const incomeNodes = dataNodesInPillar(tree, 'income', tree.incomeCategoryIds);
    const ids = incomeNodes.map((n) => n.categoryId);
    expect(ids).toContain(USER_CATEGORY_ID);
  });

  it('getIncomeLevelPeers returns Nomina as a BubbleNode', () => {
    const tree = makeUserTree();
    const overrides = computeLeafROverridesByPillar(tree, [], { recurring: [] });
    const peers = getIncomeLevelPeers(tree, overrides);
    const ids = peers.map((n) => n.id);
    expect(ids).toContain(USER_CATEGORY_ID);
  });

  it('getRootLevelPeers excludes Nomina (income-only, not expense)', () => {
    const tree = makeUserTree();
    const overrides = computeLeafROverridesByPillar(tree, [], { recurring: [] });
    const { rest, pinned } = getRootLevelPeers(tree, overrides);
    const ids = [...pinned.map((n) => n.id), ...rest.map((n) => n.id)];
    expect(ids).not.toContain(USER_CATEGORY_ID);
  });
});
