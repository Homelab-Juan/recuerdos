/// <reference types="vite/client" />

import { describe, expect, it } from 'vitest';

import type { BudgetTree, BudgetTreeNode } from '../../hooks/useBudgetTree';
import {
  countVisibleRows,
  getDrillInRows,
  getRowAction,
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
//
// `makeNestedCocheTree` extends the canonical fixture with
// `Gasolina 95` and `Gasolina 98` children of `gasolina`, for
// testing two-level drill-in (`path = ['coche', 'gasolina']`).

const COLORS = {
  coche: '#a89c89',
  gasolina: '#a89c89',
  gasolina95: '#a89c89',
  gasolina98: '#a89c89',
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
    isEmpty: false,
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

// Extended fixture: adds nested children under Gasolina for
// two-level drill-in tests.
function makeNestedCocheTree(): BudgetTree {
  const base = makeCocheTree();
  const gasolina = {
    ...base.byCategoryId.gasolina,
    childIds: ['gasolina95', 'gasolina98'],
  };
  const gasolina95 = makeNode({
    id: 'gasolina95',
    name: 'Gasolina 95',
    pillar: 'expense',
    parentId: 'gasolina',
    planned: 20,
    realized: -25,
  });
  const gasolina98 = makeNode({
    id: 'gasolina98',
    name: 'Gasolina 98',
    pillar: 'expense',
    parentId: 'gasolina',
    planned: 20,
    realized: -25,
  });
  return makeTree({
    nodes: [
      ...base.nodes.filter((n) => n.categoryId !== 'gasolina'),
      gasolina,
      gasolina95,
      gasolina98,
    ],
    incomeCategoryIds: base.incomeCategoryIds,
    expenseCategoryIds: [
      ...base.expenseCategoryIds,
      'gasolina95',
      'gasolina98',
    ],
  });
}

// ── getVisibleLeafNodes ───────────────────────────────────────────────────

describe('getVisibleLeafNodes (pillar list filter)', () => {
  it('returns top-level nodes with matching pillar descendants', () => {
    // Gastos is the only top-level node (no parentId) and has
    // expense descendants (Coche, Casa, Alquiler, etc.).
    const tree = makeCocheTree();
    const visible = getVisibleLeafNodes(
      tree,
      'expense',
      new Set(tree.expenseCategoryIds),
    );
    const ids = visible.map((n) => n.categoryId);
    expect(ids).toEqual(['gastos']);
  });

  it('excludes non-top-level children (Gasolina, Impuesto coche — nested under Coche)', () => {
    // Children of any parent (container or not) are not promoted
    // to root — they are reachable via the parent's drill-in.
    const tree = makeCocheTree();
    const visible = getVisibleLeafNodes(
      tree,
      'expense',
      new Set(tree.expenseCategoryIds),
    );
    const ids = visible.map((n) => n.categoryId);
    expect(ids).not.toContain('gasolina');
    expect(ids).not.toContain('impuestoCoche');
    expect(ids).not.toContain('coche');
    expect(ids).not.toContain('casa');
    expect(ids).not.toContain('alquiler');
  });

  it('excludes non-top-level children (Suministros under Casa, etc.)', () => {
    const tree = makeCocheTree();
    const visible = getVisibleLeafNodes(
      tree,
      'expense',
      new Set(tree.expenseCategoryIds),
    );
    const ids = visible.map((n) => n.categoryId);
    expect(ids).not.toContain('suministros');
    expect(ids).not.toContain('casa');
    expect(ids).not.toContain('coche');
  });

  it('includes containers that have matching descendants (Gastos)', () => {
    // Unlike the previous behavior, containers are now shown as
    // drillable rows when they have descendants in the pillar.
    const tree = makeCocheTree();
    const visible = getVisibleLeafNodes(
      tree,
      'expense',
      new Set(tree.expenseCategoryIds),
    );
    const ids = visible.map((n) => n.categoryId);
    expect(ids).toContain('gastos');
  });

  it('returns [] for a pillar with no items', () => {
    const tree = makeCocheTree();
    const visible = getVisibleLeafNodes(tree, 'savings');
    expect(visible).toEqual([]);
  });

  it('for savings/investment, filters by n.pillar (no mixed-pillar handling)', () => {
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
    const visible = getVisibleLeafNodes(treeWithGoal, 'savings');
    expect(visible.map((n) => n.categoryId)).toEqual(['vacaciones']);
  });

  it('returns top-level nodes for income too (Gastos has income descendants Nómina, Alquiler)', () => {
    const tree = makeCocheTree();
    const incomeVisible = getVisibleLeafNodes(
      tree,
      'income',
      new Set(tree.incomeCategoryIds),
    );
    const ids = incomeVisible.map((n) => n.categoryId);
    expect(ids).toEqual(['gastos']);
  });
});

// ── getDrillInRows ────────────────────────────────────────────────────────

describe('getDrillInRows (recursive drill-in rows)', () => {
  it('at the pillar root (path = []), returns base=undefined and the top-level nodes as children', () => {
    // Gastos is the only top-level node; its children are
    // reachable via drill-in.
    const tree = makeCocheTree();
    const { base, children } = getDrillInRows(
      tree,
      [],
      'expense',
      new Set(tree.expenseCategoryIds),
    );
    expect(base).toBeUndefined();
    expect(children.map((n) => n.categoryId)).toEqual(['gastos']);
  });

  it('matches getVisibleLeafNodes at the root level (regression guard)', () => {
    const tree = makeCocheTree();
    const pillarSet = new Set(tree.expenseCategoryIds);
    const drillInChildren = getDrillInRows(tree, [], 'expense', pillarSet).children;
    const visible = getVisibleLeafNodes(tree, 'expense', pillarSet);
    expect(drillInChildren).toEqual(visible);
  });

  it('at one level (path = ["coche"]), returns coche as base + direct children', () => {
    const tree = makeCocheTree();
    const { base, children } = getDrillInRows(
      tree,
      ['coche'],
      'expense',
      new Set(tree.expenseCategoryIds),
    );
    expect(base?.categoryId).toBe('coche');
    expect(children.map((n) => n.categoryId).sort()).toEqual([
      'gasolina',
      'impuestoCoche',
    ]);
  });

  it('at two levels (path = ["coche", "gasolina"]), drills into the nested fixture', () => {
    const tree = makeNestedCocheTree();
    const { base, children } = getDrillInRows(
      tree,
      ['coche', 'gasolina'],
      'expense',
      new Set(tree.expenseCategoryIds),
    );
    expect(base?.categoryId).toBe('gasolina');
    expect(children.map((n) => n.categoryId).sort()).toEqual([
      'gasolina95',
      'gasolina98',
    ]);
  });

  it('returns base=undefined + children=[] for an invalid path (deleted category)', () => {
    const tree = makeCocheTree();
    const { base, children } = getDrillInRows(
      tree,
      ['nonexistent'],
      'expense',
      new Set(tree.expenseCategoryIds),
    );
    expect(base).toBeUndefined();
    expect(children).toEqual([]);
  });

  it('filters children by the list\'s pillar at the drill-in (income-only child excluded from expense drill-in)', () => {
    // Build a tree where coche has a child "freelance" that is
    // income-classified. The freelance child should NOT appear
    // in the expense drill-in view.
    const tree = makeCocheTree();
    const freelance = makeNode({
      id: 'freelance',
      name: 'Freelance',
      pillar: 'income',
      parentId: 'coche',
      planned: 100,
      realized: 100,
    });
    const coche = {
      ...tree.byCategoryId.coche,
      childIds: ['gasolina', 'impuestoCoche', 'freelance'],
    };
    const treeWithFreelance = makeTree({
      nodes: [
        ...tree.nodes.filter((n) => n.categoryId !== 'coche'),
        coche,
        freelance,
      ],
      incomeCategoryIds: [...tree.incomeCategoryIds, 'freelance'],
      expenseCategoryIds: tree.expenseCategoryIds,
    });
    const { base, children } = getDrillInRows(
      treeWithFreelance,
      ['coche'],
      'expense',
      new Set(treeWithFreelance.expenseCategoryIds),
    );
    expect(base?.categoryId).toBe('coche');
    expect(children.map((n) => n.categoryId).sort()).toEqual([
      'gasolina',
      'impuestoCoche',
    ]);
    expect(children.map((n) => n.categoryId)).not.toContain('freelance');
  });

  it('shows the mixed-pillar container at root in both lists (drill-in reveals mixed child)', () => {
    // Gastos has Alquiler (in both incomeCategoryIds and
    // expenseCategoryIds). Gastos shows at root for both expense
    // and income lists. Drilling into Gastos reveals Alquiler.
    const tree = makeCocheTree();
    const expenseChildren = getDrillInRows(
      tree,
      [],
      'expense',
      new Set(tree.expenseCategoryIds),
    ).children;
    const incomeChildren = getDrillInRows(
      tree,
      [],
      'income',
      new Set(tree.incomeCategoryIds),
    ).children;
    // At root, both lists show Gastos (the container with
    // matching descendants).
    expect(expenseChildren.map((n) => n.categoryId)).toEqual(['gastos']);
    expect(incomeChildren.map((n) => n.categoryId)).toEqual(['gastos']);
    // Drilling into Gastos reveals Alquiler in both lists.
    const expenseChildIds = getDrillInRows(
      tree,
      ['gastos'],
      'expense',
      new Set(tree.expenseCategoryIds),
    ).children.map((n) => n.categoryId);
    const incomeChildIds = getDrillInRows(
      tree,
      ['gastos'],
      'income',
      new Set(tree.incomeCategoryIds),
    ).children.map((n) => n.categoryId);
    expect(expenseChildIds).toContain('alquiler');
    expect(incomeChildIds).toContain('alquiler');
  });

  it('returns base + children (count = children.length, base excluded)', () => {
    const tree = makeCocheTree();
    const { base, children } = getDrillInRows(
      tree,
      ['coche'],
      'expense',
      new Set(tree.expenseCategoryIds),
    );
    expect(base).toBeDefined();
    // Per the user-requested "children only" rule, the count
    // shown in the header is the number of direct children, not
    // including the base row.
    expect(children.length).toBe(2);
  });

  it('for savings/investment, filters children by n.pillar (no category set)', () => {
    const tree = makeCocheTree();
    const goal = makeNode({
      id: 'vacaciones',
      name: 'Vacaciones',
      pillar: 'savings',
      parentId: 'gastos',
      childIds: ['subvacaciones'],
      planned: 200,
      realized: 50,
    });
    const subgoal = makeNode({
      id: 'subvacaciones',
      name: 'Sub Vacaciones',
      pillar: 'savings',
      parentId: 'vacaciones',
      planned: 100,
      realized: 25,
    });
    const treeWithSubgoal = makeTree({
      nodes: [...tree.nodes, goal, subgoal],
      incomeCategoryIds: tree.incomeCategoryIds,
      expenseCategoryIds: tree.expenseCategoryIds,
    });
    const { base, children } = getDrillInRows(treeWithSubgoal, ['vacaciones'], 'savings');
    expect(base?.categoryId).toBe('vacaciones');
    expect(children.map((n) => n.categoryId)).toEqual(['subvacaciones']);
  });

  it('drill-in: shows intermediate parent whose descendant is in the pillar set', () => {
    // Nomina bug: Gastos (top-level) → Trabajo (not in incomeCatIds)
    // → Nomina (in incomeCatIds). Drilling into Gastos must show
    // Trabajo so the user can drill further to reach Nomina.
    const tree = makeCocheTree();
    const trabajo = makeNode({
      id: 'trabajo',
      name: 'Trabajo',
      parentId: 'gastos',
      childIds: ['nomina'],
    });
    const nomina = makeNode({
      id: 'nomina',
      name: 'Nómina',
      pillar: 'income',
      parentId: 'trabajo',
      planned: 3100,
      realized: 3100,
    });
    // Update gastos to include trabajo as a child
    const gastos = { ...tree.byCategoryId.gastos, childIds: [...tree.byCategoryId.gastos.childIds, 'trabajo'] };
    const treeWithIntermediary = makeTree({
      nodes: tree.nodes.map((n) => (n.categoryId === 'gastos' ? gastos : n)).concat([trabajo, nomina]),
      incomeCategoryIds: [...tree.incomeCategoryIds, 'nomina'],
      expenseCategoryIds: tree.expenseCategoryIds,
    });
    // Pillar root: Gastos shows (has nomina descendant in income set)
    const rootChildren = getDrillInRows(treeWithIntermediary, [], 'income', new Set(treeWithIntermediary.incomeCategoryIds)).children;
    expect(rootChildren.map((n) => n.categoryId)).toContain('gastos');
    // Drill into Gastos: Trabajo appears (its descendant Nomina is in the set)
    const gastosDrill = getDrillInRows(treeWithIntermediary, ['gastos'], 'income', new Set(treeWithIntermediary.incomeCategoryIds));
    expect(gastosDrill.children.map((n) => n.categoryId)).toContain('trabajo');
    // Drill into Trabajo: Nomina appears (directly in the set)
    const trabajoDrill = getDrillInRows(treeWithIntermediary, ['gastos', 'trabajo'], 'income', new Set(treeWithIntermediary.incomeCategoryIds));
    expect(trabajoDrill.children.map((n) => n.categoryId)).toEqual(['nomina']);
  });
});

// ── getRowAction ──────────────────────────────────────────────────────────

describe('getRowAction (row tap → action)', () => {
  it('base row: opens the aggregated popup with engine R/P (coche -55, P=70)', () => {
    // The base row of a drill-in view opens the aggregated
    // TransactionsSheet (own + descendants). R/P come from the
    // engine's per-node aggregate, matching the bubble view's
    // center tap. The per-pillar override is intentionally
    // ignored.
    const tree = makeCocheTree();
    const coche = tree.byCategoryId.coche;
    const action = getRowAction(coche, 'base', 'expense', { coche: -5 });
    expect(action.kind).toBe('aggregate-popup');
    if (action.kind !== 'aggregate-popup') return;
    expect(action.state.aggregate).toBe(true);
    expect(action.state.categoryId).toBe('coche');
    expect(action.state.categoryName).toBe('coche');
    expect(action.state.realized).toBe(-55);
    expect(action.state.planned).toBe(70);
    expect(action.state.pillar).toBe('expense');
  });

  it('base row: scopes the aggregated popup to the LIST\'s pillar', () => {
    const tree = makeCocheTree();
    const coche = tree.byCategoryId.coche;
    const action = getRowAction(coche, 'base', 'expense', {});
    if (action.kind !== 'aggregate-popup') throw new Error('wrong kind');
    expect(action.state.pillar).toBe('expense');
  });

  it('child row with children: drills in (no popup)', () => {
    // coche has children (Gasolina, Impuesto coche). When
    // tapped as a child row in another level's drill-in view,
    // it should drill in, NOT open a popup.
    const tree = makeNestedCocheTree();
    const coche = tree.byCategoryId.coche;
    const action = getRowAction(coche, 'child', 'expense', {});
    expect(action).toEqual({ kind: 'drill-in' });
  });

  it('child row without children: opens the leaf popup with per-pillar override', () => {
    const tree = makeCocheTree();
    const alquiler = tree.byCategoryId.alquiler;
    const action = getRowAction(alquiler, 'child', 'expense', { alquiler: -5 });
    expect(action.kind).toBe('leaf-popup');
    if (action.kind !== 'leaf-popup') return;
    expect(action.state.aggregate).toBe(false);
    expect(action.state.categoryId).toBe('alquiler');
    expect(action.state.realized).toBe(-5);
    expect(action.state.pillar).toBe('expense');
  });

  it('child row of a mixed-pillar leaf: returns the matching side per the list\'s pillar', () => {
    // Alquiler has +50 income and -5 expense. In the Ingresos
    // list, the override is +50; in the Gastos list, it's -5.
    const tree = makeCocheTree();
    const alquiler = tree.byCategoryId.alquiler;
    const incomeAction = getRowAction(alquiler, 'child', 'income', { alquiler: 50 });
    if (incomeAction.kind !== 'leaf-popup') throw new Error('wrong kind');
    expect(incomeAction.state.realized).toBe(50);
    expect(incomeAction.state.pillar).toBe('income');

    const expenseAction = getRowAction(alquiler, 'child', 'expense', { alquiler: -5 });
    if (expenseAction.kind !== 'leaf-popup') throw new Error('wrong kind');
    expect(expenseAction.state.realized).toBe(-5);
    expect(expenseAction.state.pillar).toBe('expense');
  });

  it('child row without override: falls back to the engine R for a real leaf', () => {
    const tree = makeCocheTree();
    const nomina = tree.byCategoryId.nomina;
    const action = getRowAction(nomina, 'child', 'income', {});
    expect(action.kind).toBe('leaf-popup');
    if (action.kind !== 'leaf-popup') return;
    expect(action.state.realized).toBe(nomina.realized);
  });

  it('base row: ignores the per-pillar override (engine R wins for aggregated popup)', () => {
    // The coche override (-5) is wrong for an aggregated popup.
    // The base row's R should be the engine's aggregate (-55),
    // not the per-pillar override.
    const tree = makeCocheTree();
    const coche = tree.byCategoryId.coche;
    const action = getRowAction(coche, 'base', 'expense', { coche: -5 });
    if (action.kind !== 'aggregate-popup') throw new Error('wrong kind');
    expect(action.state.realized).toBe(-55);
  });

  it('falls back to the default color when the node has no color', () => {
    const tree = makeCocheTree();
    const colorless = {
      ...tree.byCategoryId.coche,
      color: undefined,
    };
    const action = getRowAction(colorless, 'base', 'expense', {});
    if (action.kind !== 'aggregate-popup') throw new Error('wrong kind');
    expect(action.state.color).toBe('#7c9070');
  });

  it('nested child with its own override: leaf popup uses the override', () => {
    // Inside a drill-in view into coche, Gasolina is a child
    // row. Tapping opens the leaf popup with the per-pillar R
    // override (-50, not the engine's -50 which happens to be
    // the same here).
    const tree = makeCocheTree();
    const gasolina = tree.byCategoryId.gasolina;
    const action = getRowAction(gasolina, 'child', 'expense', { gasolina: -50 });
    if (action.kind !== 'leaf-popup') throw new Error('wrong kind');
    expect(action.state.categoryId).toBe('gasolina');
    expect(action.state.realized).toBe(-50);
  });
});

// ── countVisibleRows ──────────────────────────────────────────────────────

describe('countVisibleRows (pillar card "N categorías")', () => {
  it('counts top-level nodes per pillar (hierarchy preserved)', () => {
    const tree = makeCocheTree();
    const counts = countVisibleRows(tree);
    // Gastos is the only top-level node with expense descendants
    expect(counts.expense).toBe(1);
    // Gastos also has income descendants (Nómina, Alquiler)
    expect(counts.income).toBe(1);
    expect(counts.savings).toBe(0);
    expect(counts.investment).toBe(0);
  });

  it('count is NOT the number of leaves in the category set', () => {
    const tree = makeCocheTree();
    const counts = countVisibleRows(tree);
    // expenseCategoryIds has 6 entries; only 1 top-level node
    expect(counts.expense).toBe(1);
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
    expect(counts.savings).toBe(1);
  });

  it('use r-data: Nomina appears in getDrillInRows at income root (single top-level category)', () => {
    const tree = makeTree({
      nodes: [makeNode({
        id: 'nomina',
        name: 'Nomina',
        pillar: 'income',
        planned: 3100,
        realized: 3100,
      })],
      incomeCategoryIds: ['nomina'],
      expenseCategoryIds: [],
    });
    const { base, children } = getDrillInRows(tree, [], 'income', new Set(tree.incomeCategoryIds));
    expect(base).toBeUndefined();
    const ids = children.map((n) => n.categoryId);
    expect(ids).toContain('nomina');
  });

  it('user-data: drill into Gastos shows intermediate Trabajo (descendant Nomina in income set)', () => {
    const nomina = makeNode({
      id: 'nomina',
      name: 'Nómina',
      pillar: 'income',
      parentId: 'trabajo',
      planned: 3100,
      realized: 3100,
    });
    const trabajo = makeNode({
      id: 'trabajo',
      name: 'Trabajo',
      parentId: 'gastos',
      childIds: ['nomina'],
    });
    const gastos = makeNode({
      id: 'gastos',
      name: 'Gastos',
      isContainer: true,
      childIds: ['trabajo'],
    });
    const tree = makeTree({
      nodes: [gastos, trabajo, nomina],
      incomeCategoryIds: ['nomina'],
      expenseCategoryIds: [],
    });
    // Root level: Gastos shows (has nomina descendant in income set)
    const root = getDrillInRows(tree, [], 'income', new Set(tree.incomeCategoryIds));
    expect(root.children.map((n) => n.categoryId)).toContain('gastos');
    // Drill into Gastos: Trabajo appears (its descendant Nomina is in income set)
    const gastosDrill = getDrillInRows(tree, ['gastos'], 'income', new Set(tree.incomeCategoryIds));
    expect(gastosDrill.children.map((n) => n.categoryId)).toContain('trabajo');
    // Drill into Trabajo: Nomina appears (directly in income set)
    const trabajoDrill = getDrillInRows(tree, ['gastos', 'trabajo'], 'income', new Set(tree.incomeCategoryIds));
    expect(trabajoDrill.children.map((n) => n.categoryId)).toEqual(['nomina']);
  });
});
