/// <reference types="vite/client" />

import { describe, expect, it } from 'vitest';

import type { BudgetTree, BudgetTreeNode } from '../../hooks/useBudgetTree';
import {
  applyPillarListR,
  countVisibleRows,
  getRowPopupState,
  getVisibleLeafNodes,
} from './pillarListLogic';

// ── Test fixtures ─────────────────────────────────────────────────────────
//
// `coche` is the canonical self-aggregated leaf: it has its own
// expense tx (-5) and two expense subcategories (Gasolina -50,
// Impuesto coche 0). The engine's `node.realized` for coche is
// the aggregate over the descendant set (-5 + -50 + 0 = -55).
//
// `alquiler` is a mixed-pillar real leaf: it has +50 income
// and -5 expense tx, no children. The engine's `node.realized`
// is the signed sum (+50 + -5 = 45).
//
// `Nomina` is a plain income real leaf.
//
// `Casa` is a real leaf under a non-container parent
// (Suministros), so it is NOT a top-level row.
//
// `Gastos` is a container (no own data, only children).

const COLORS = {
  coche: '#a89c89',
  gasolina: '#a89c89',
  impuestoCoche: '#a89c89',
  alquiler: '#a89c89',
  nomina: '#a89c89',
  casa: '#a89c89',
  suministros: '#a89c89',
  gastos: '#a89c89',
};

function makeNode(args: {
  id: string;
  name: string;
  pillar?: BudgetTreeNode['pillar'];
  parentId?: string;
  childIds?: string[];
  planned?: number;
  realized?: number;
  isContainer?: boolean;
  color?: string;
}): BudgetTreeNode {
  return {
    categoryId: args.id,
    parentId: args.parentId,
    name: args.name,
    color: args.color ?? COLORS[args.id as keyof typeof COLORS] ?? '#a89c89',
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

// Canonical fixture: the "coche" self-aggregated leaf scenario.
function makeCocheTree(): BudgetTree {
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
  const gastos = makeNode({
    id: 'gastos',
    name: 'Gastos',
    childIds: ['coche', 'nomina', 'alquiler', 'casa', 'suministros'],
    isContainer: true,
  });
  const nomina = makeNode({
    id: 'nomina',
    name: 'Nómina',
    pillar: 'income',
    parentId: 'gastos',
    planned: 3200,
    realized: 3200,
  });
  // Mixed-pillar real leaf: +50 income, -5 expense. No children.
  const alquiler = makeNode({
    id: 'alquiler',
    name: 'Alquiler',
    pillar: 'expense',
    parentId: 'gastos',
    planned: 450,
    realized: 45,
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
    nodes: [coche, gasolina, impuestoCoche, gastos, nomina, alquiler, casa, suministros],
    incomeCategoryIds: ['nomina', 'alquiler'],
    expenseCategoryIds: ['coche', 'gasolina', 'impuestoCoche', 'alquiler', 'casa', 'suministros'],
  });
}

// ── getVisibleLeafNodes ───────────────────────────────────────────────────

describe('getVisibleLeafNodes (pillar list filter)', () => {
  it('returns top-level non-container leaves under container parents', () => {
    const tree = makeCocheTree();
    const visible = getVisibleLeafNodes(
      tree,
      'expense',
      new Set(tree.expenseCategoryIds),
    );
    const ids = visible.map((n) => n.categoryId).sort();
    expect(ids).toEqual(['alquiler', 'casa', 'coche']);
  });

  it('excludes children of self-aggregated leaves (Gasolina, Impuesto coche)', () => {
    // coche has its own data and subcategories; the subcategories
    // are reachable via the coche aggregated popup, not as
    // separate rows in the Gastos list.
    const tree = makeCocheTree();
    const visible = getVisibleLeafNodes(
      tree,
      'expense',
      new Set(tree.expenseCategoryIds),
    );
    const ids = visible.map((n) => n.categoryId);
    expect(ids).not.toContain('gasolina');
    expect(ids).not.toContain('impuestoCoche');
  });

  it('excludes children of non-container parents (Suministros under Casa)', () => {
    // Casa is a real leaf (no own planned+realized in this fixture,
    // but it has a non-container parent — wait, Casa's parent is
    // Gastos, which IS a container. So Casa is top-level. But
    // Suministros's parent is Casa, which is NOT a container, so
    // Suministros is filtered out.
    const tree = makeCocheTree();
    const visible = getVisibleLeafNodes(
      tree,
      'expense',
      new Set(tree.expenseCategoryIds),
    );
    const ids = visible.map((n) => n.categoryId);
    expect(ids).not.toContain('suministros');
    expect(ids).toContain('casa');
  });

  it('excludes containers (Gastos itself)', () => {
    const tree = makeCocheTree();
    const visible = getVisibleLeafNodes(
      tree,
      'expense',
      new Set(tree.expenseCategoryIds),
    );
    const ids = visible.map((n) => n.categoryId);
    expect(ids).not.toContain('gastos');
  });

  it('returns [] for a pillar with no items', () => {
    const tree = makeCocheTree();
    const visible = getVisibleLeafNodes(tree, 'savings');
    expect(visible).toEqual([]);
  });

  it('for savings/investment, filters by n.pillar (no mixed-pillar handling)', () => {
    const tree = makeCocheTree();
    // No savings nodes in the fixture, but a goal node should
    // appear under its container parent.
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
    const visible = getVisibleLeafNodes(treeWithGoal, 'savings');
    expect(visible.map((n) => n.categoryId)).toEqual(['vacaciones']);
  });

  it('excludes expense-only categories from the income list (and vice versa)', () => {
    const tree = makeCocheTree();
    const incomeVisible = getVisibleLeafNodes(
      tree,
      'income',
      new Set(tree.incomeCategoryIds),
    );
    // Only nomina and alquiler are in incomeCategoryIds. coche,
    // gasolina, impuestoCoche, casa, suministros are expense-only.
    const ids = incomeVisible.map((n) => n.categoryId).sort();
    expect(ids).toEqual(['alquiler', 'nomina']);
  });
});

// ── applyPillarListR ──────────────────────────────────────────────────────

describe('applyPillarListR (row R override)', () => {
  // The override for coche in the expense pillar is -5 (own tx
  // only). The engine's per-node R is -55 (aggregate over
  // descendants). The override is INCORRECT for coche; the row
  // must use the engine's R.
  const overridesExpense = {
    coche: -5,
    gasolina: -50,
    impuestoCoche: 0,
    alquiler: -5,
    nomina: 3200,
    casa: -150,
    suministros: -100,
  };

  it('uses the override for a real leaf (Alquiler expense side)', () => {
    const tree = makeCocheTree();
    const alquiler = tree.byCategoryId.alquiler;
    const result = applyPillarListR(alquiler, overridesExpense);
    expect(result.realized).toBe(-5);
  });

  it('uses the engine R for a self-aggregated leaf (coche with -55, NOT -5)', () => {
    // This is the bug fix. Before the fix, coche's row showed -5
    // (the override). After the fix, it shows -55 (the engine's
    // aggregate over descendants + own).
    const tree = makeCocheTree();
    const coche = tree.byCategoryId.coche;
    const result = applyPillarListR(coche, overridesExpense);
    expect(result.realized).toBe(-55);
  });

  it('uses the engine R for a self-aggregated leaf (Casa with -150, NOT -150 via override)', () => {
    // Casa is a real leaf (no own data in this fixture, but the
    // fixture has it as a leaf). Wait — Casa has a child
    // (Suministros). Let me check: Casa.childIds = ['suministros'],
    // so Casa has children. Casa is therefore a self-aggregated
    // leaf in this fixture, NOT a real leaf.
    // Actually in this fixture Casa is not a real leaf because
    // it has Suministros as a child. So applyPillarListR skips
    // the override and uses the engine R (-150).
    const tree = makeCocheTree();
    const casa = tree.byCategoryId.casa;
    const result = applyPillarListR(casa, overridesExpense);
    expect(result.realized).toBe(-150);
  });

  it('falls back to the engine R when no override is provided for a real leaf', () => {
    const tree = makeCocheTree();
    const nomina = tree.byCategoryId.nomina;
    // nomina has no override entry.
    const result = applyPillarListR(nomina, {});
    expect(result.realized).toBe(nomina.realized);
  });

  it('returns the node unchanged for a self-aggregated leaf (no override applied)', () => {
    const tree = makeCocheTree();
    const coche = tree.byCategoryId.coche;
    const result = applyPillarListR(coche, {});
    // No override, no children to override either, so the node is
    // returned as-is. (applyPillarListR only mutates when an
    // override is present AND the node has no children.)
    expect(result).toBe(coche);
  });

  it('does not mutate the input node', () => {
    const tree = makeCocheTree();
    const alquiler = tree.byCategoryId.alquiler;
    const originalRealized = alquiler.realized;
    applyPillarListR(alquiler, overridesExpense);
    expect(alquiler.realized).toBe(originalRealized);
  });
});

// ── getRowPopupState ──────────────────────────────────────────────────────

describe('getRowPopupState (tap → popup)', () => {
  it('opens the aggregated popup for a self-aggregated leaf (coche)', () => {
    // The user-reported bug: clicking on coche should open the
    // aggregated TransactionsSheet listing coche + Gasolina +
    // Impuesto coche. NOT a drill-in to a sub-list.
    const tree = makeCocheTree();
    const coche = tree.byCategoryId.coche;
    const state = getRowPopupState(coche, 'expense', {});
    expect(state.aggregate).toBe(true);
    expect(state.categoryId).toBe('coche');
    expect(state.categoryName).toBe('coche');
    expect(state.realized).toBe(-55);
    expect(state.planned).toBe(70);
    expect(state.pillar).toBe('expense');
  });

  it('scopes the aggregated popup to the LIST\'s pillar (not the node\'s classified pillar)', () => {
    // A mixed-pillar self-aggregated leaf would be opened in the
    // list's pillar. In this fixture, coche is expense-only, so
    // we verify the pillar is the list's pillar ('expense').
    const tree = makeCocheTree();
    const coche = tree.byCategoryId.coche;
    const state = getRowPopupState(coche, 'expense', {});
    expect(state.pillar).toBe('expense');
  });

  it('opens the single-category popup for a real leaf (Alquiler)', () => {
    const tree = makeCocheTree();
    const alquiler = tree.byCategoryId.alquiler;
    const state = getRowPopupState(alquiler, 'expense', {
      alquiler: -5,
    });
    expect(state.aggregate).toBe(false);
    expect(state.categoryId).toBe('alquiler');
    expect(state.realized).toBe(-5);
    expect(state.pillar).toBe('expense');
  });

  it('applies the per-pillar R override for a mixed-pillar real leaf', () => {
    // Alquiler is classified as 'expense' (most-recent tx is -5)
    // but has a +50 income tx too. In the Ingresos list, the
    // override gives the income side (+50). In the Gastos list,
    // the override gives the expense side (-5).
    const tree = makeCocheTree();
    const alquiler = tree.byCategoryId.alquiler;
    const incomeState = getRowPopupState(alquiler, 'income', {
      alquiler: 50,
    });
    expect(incomeState.aggregate).toBe(false);
    expect(incomeState.realized).toBe(50);
    expect(incomeState.pillar).toBe('income');
  });

  it('falls back to the engine R when no override is provided for a real leaf', () => {
    const tree = makeCocheTree();
    const nomina = tree.byCategoryId.nomina;
    const state = getRowPopupState(nomina, 'income', {});
    expect(state.aggregate).toBe(false);
    expect(state.realized).toBe(nomina.realized);
  });

  it('uses the engine R for a self-aggregated leaf even when an override exists', () => {
    // The coche override (-5) is wrong for the row R. The popup
    // for a self-aggregated leaf uses the engine's aggregate R
    // (-55), not the per-pillar override. This is the row R
    // AND the popup header R, both consistent.
    const tree = makeCocheTree();
    const coche = tree.byCategoryId.coche;
    const state = getRowPopupState(coche, 'expense', {
      coche: -5,
    });
    expect(state.aggregate).toBe(true);
    expect(state.realized).toBe(-55);
  });

  it('falls back to the default color when the node has no color', () => {
    const tree = makeCocheTree();
    const colorless = {
      ...tree.byCategoryId.coche,
      color: undefined,
    };
    const state = getRowPopupState(colorless, 'expense', {});
    expect(state.color).toBe('#7c9070');
  });
});

// ── countVisibleRows ──────────────────────────────────────────────────────

describe('countVisibleRows (pillar card "N categorías")', () => {
  it('counts top-level non-container leaves per pillar', () => {
    const tree = makeCocheTree();
    const counts = countVisibleRows(tree);
    // expense: coche (top-level), alquiler (top-level), casa
    // (top-level under gastos). NOT gasolina/impuestoCoche
    // (children of coche), NOT suministros (child of casa).
    expect(counts.expense).toBe(3);
    // income: nomina, alquiler. Both top-level under gastos.
    expect(counts.income).toBe(2);
    // savings/investment: no goals in the fixture.
    expect(counts.savings).toBe(0);
    expect(counts.investment).toBe(0);
  });

  it('does NOT count children of self-aggregated leaves', () => {
    // The bug: previously the count was the engine's
    // expenseCategoryIds.length (3 for coche + gasolina + impuesto
    // = 3), but coche's children were not separate rows. After
    // the fix, the count is the number of top-level rows (1
    // visible row: coche). With the additional top-level
    // categories in the fixture, we get 3 (coche, alquiler, casa).
    const tree = makeCocheTree();
    const counts = countVisibleRows(tree);
    // coche's children (gasolina, impuestoCoche) are NOT counted.
    expect(counts.expense).not.toBe(tree.expenseCategoryIds.length);
  });

  it('counts a savings/investment goal as a top-level row', () => {
    const tree = makeCocheTree();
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
    const counts = countVisibleRows(treeWithGoal);
    expect(counts.savings).toBe(1);
  });

  it('does not count a savings node whose parent is a non-container', () => {
    const tree = makeCocheTree();
    // A savings node under a non-container parent is not a
    // top-level row.
    const subgoal = makeNode({
      id: 'subvacaciones',
      name: 'Sub Vacaciones',
      pillar: 'savings',
      parentId: 'vacaciones',
      planned: 100,
      realized: 25,
    });
    const vacaciones = makeNode({
      id: 'vacaciones',
      name: 'Vacaciones',
      pillar: 'savings',
      parentId: 'gastos',
      childIds: ['subvacaciones'],
      planned: 200,
      realized: 50,
    });
    const treeWithSubgoal = makeTree({
      nodes: [...tree.nodes.filter((n) => n.categoryId !== 'vacaciones'), vacaciones, subgoal],
      incomeCategoryIds: tree.incomeCategoryIds,
      expenseCategoryIds: tree.expenseCategoryIds,
    });
    const counts = countVisibleRows(treeWithSubgoal);
    expect(counts.savings).toBe(1); // Only vacaciones, not subvacaciones.
  });
});
