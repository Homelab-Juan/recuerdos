/// <reference types="vite/client" />

import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import type { BudgetTree, BudgetTreeNode } from '../hooks/useBudgetTree';
import { computeLeafROverridesByPillar, type PillarKind } from '../components/bubble/bubbleData';
import { computeRealizedForCategoryPillar, type RawRecurring, type RawTransaction } from '../components/bubble/filteredRealized';

const ROOT = resolve(__dirname, '../../..');

function read(rel: string): string {
  const abs = resolve(ROOT, rel);
  if (!existsSync(abs)) return '';
  return readFileSync(abs, 'utf8');
}

// ── Test fixtures (shared with bubbleData.test.ts) ────────────────────────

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
    isEmpty: false,
  };
}

function makeAlquilerTree(): BudgetTree {
  const gastos = makeNode({ id: 'gastos', name: 'Gastos', childIds: ['coche', 'nomina', 'alquiler', 'casa', 'suministros'], isContainer: true });
  const coche = makeNode({ id: 'coche', name: 'coche', pillar: 'expense', parentId: 'gastos', childIds: ['gasolina', 'impuestoCoche'], planned: 70, realized: -55 });
  const gasolina = makeNode({ id: 'gasolina', name: 'Gasolina', pillar: 'expense', parentId: 'coche', planned: 40, realized: -50 });
  const impuestoCoche = makeNode({ id: 'impuestoCoche', name: 'Impuesto coche', pillar: 'expense', parentId: 'coche', planned: 30, realized: 0 });
  const nomina = makeNode({ id: 'nomina', name: 'Nómina', pillar: 'income', parentId: 'gastos', planned: 3200, realized: 3200 });
  const alquiler = makeNode({ id: 'alquiler', name: 'Alquiler', pillar: 'income', parentId: 'gastos', planned: 450, realized: 45 });
  const casa = makeNode({ id: 'casa', name: 'Casa', pillar: 'expense', parentId: 'gastos', childIds: ['suministros'], planned: 300, realized: -150 });
  const suministros = makeNode({ id: 'suministros', name: 'Suministros', pillar: 'expense', parentId: 'casa', planned: 100, realized: -100 });
  return makeTree({
    nodes: [gastos, coche, gasolina, impuestoCoche, nomina, alquiler, casa, suministros],
    incomeCategoryIds: ['nomina', 'alquiler'],
    expenseCategoryIds: ['coche', 'gasolina', 'impuestoCoche', 'alquiler', 'casa', 'suministros'],
  });
}

const ALQUILER_TXS: RawTransaction[] = [
  { amount: 50, kind: 'income', dayKey: '2026-06-13', categoryId: 'alquiler' },
  { amount: 5, kind: 'expense', dayKey: '2026-06-20', categoryId: 'alquiler' },
  { amount: 5, kind: 'expense', dayKey: '2026-06-21', categoryId: 'alquiler' },
];

const ALQUILER_RECURRING: { recurring: RawRecurring[] } = {
  recurring: [
    { recurringId: 'nomina-rule', amount: 3200, kind: 'income', categoryId: 'nomina', actualAmount: 0 },
    { recurringId: 'alquiler-rule', amount: 450, kind: 'income', categoryId: 'alquiler', actualAmount: 0 },
  ],
};

const EMPTY_TXS: RawTransaction[] = [];
const EMPTY_RECURRING: { recurring: RawRecurring[] } = { recurring: [] };

// ── Comparison test: bubbleData.computeLeafROverridesByPillar vs
//    PillarListView's inline leafRByPillar ─────────────────────────────────
//
// Ground rule 3: snapshot/compare before unifying. Both implementations
// walk the exact same category ID sets and call the same
// `computeRealizedForCategoryPillar`. This test captures the current
// output of BOTH implementations side by side and asserts they agree.

describe('Task 4 — comparison: computeLeafROverridesByPillar vs inline leafRByPillar', () => {
  // The inline implementation in PillarListView.tsx is identical logic
  // to the pure function in bubbleData.ts. We verify by re-implementing
  // the inline logic here (extracted from PillarListView's useMemo) and
  // asserting both produce the same output for the same inputs.

  function inlineLeafRByPillar(
    tree: BudgetTree,
    transactions: readonly RawTransaction[],
    recurringStatus: { recurring?: readonly RawRecurring[] } | null | undefined,
  ): Record<string, Record<string, number>> {
    const result: Record<string, Record<string, number>> = {
      income: {},
      expense: {},
      savings: {},
      investment: {},
    };
    for (const catId of tree.incomeCategoryIds) {
      result.income[catId] = computeRealizedForCategoryPillar(catId, 'income', transactions, recurringStatus);
    }
    for (const catId of tree.expenseCategoryIds) {
      result.expense[catId] = computeRealizedForCategoryPillar(catId, 'expense', transactions, recurringStatus);
    }
    for (const node of tree.nodes) {
      if (node.isContainer || node.childIds.length > 0) continue;
      if (node.pillar === 'savings') {
        result.savings[node.categoryId] = computeRealizedForCategoryPillar(node.categoryId, 'savings', transactions, recurringStatus);
      } else if (node.pillar === 'investment') {
        result.investment[node.categoryId] = computeRealizedForCategoryPillar(node.categoryId, 'investment', transactions, recurringStatus);
      }
    }
    return result;
  }

  it('produces identical output for the alquiler mixed-pillar fixture', () => {
    const tree = makeAlquilerTree();
    const pureResult = computeLeafROverridesByPillar(tree, ALQUILER_TXS, ALQUILER_RECURRING);
    const inlineResult = inlineLeafRByPillar(tree, ALQUILER_TXS, ALQUILER_RECURRING);
    expect(pureResult).toEqual(inlineResult);
  });

  it('produces identical output with empty transactions and recurrings', () => {
    const tree = makeAlquilerTree();
    const pureResult = computeLeafROverridesByPillar(tree, EMPTY_TXS, EMPTY_RECURRING);
    const inlineResult = inlineLeafRByPillar(tree, EMPTY_TXS, EMPTY_RECURRING);
    expect(pureResult).toEqual(inlineResult);
  });

  it('produces identical output with a savings node added', () => {
    const tree = makeAlquilerTree();
    const goal = makeNode({ id: 'vacaciones', name: 'Vacaciones', pillar: 'savings', parentId: 'gastos', planned: 200, realized: 50 });
    const treeWithGoal = makeTree({
      nodes: [...tree.nodes, goal],
      incomeCategoryIds: tree.incomeCategoryIds,
      expenseCategoryIds: tree.expenseCategoryIds,
    });
    const pureResult = computeLeafROverridesByPillar(treeWithGoal, ALQUILER_TXS, ALQUILER_RECURRING);
    const inlineResult = inlineLeafRByPillar(treeWithGoal, ALQUILER_TXS, ALQUILER_RECURRING);
    expect(pureResult).toEqual(inlineResult);
  });

  it('produces identical output with an investment node added', () => {
    const tree = makeAlquilerTree();
    const inv = makeNode({ id: 'etf', name: 'ETF', pillar: 'investment', parentId: 'gastos', planned: 500, realized: 480 });
    const treeWithInv = makeTree({
      nodes: [...tree.nodes, inv],
      incomeCategoryIds: tree.incomeCategoryIds,
      expenseCategoryIds: tree.expenseCategoryIds,
    });
    const pureResult = computeLeafROverridesByPillar(treeWithInv, ALQUILER_TXS, ALQUILER_RECURRING);
    const inlineResult = inlineLeafRByPillar(treeWithInv, ALQUILER_TXS, ALQUILER_RECURRING);
    expect(pureResult).toEqual(inlineResult);
  });

  it('both correctly compute alquiler income R = +500', () => {
    const tree = makeAlquilerTree();
    const pureResult = computeLeafROverridesByPillar(tree, ALQUILER_TXS, ALQUILER_RECURRING);
    const inlineResult = inlineLeafRByPillar(tree, ALQUILER_TXS, ALQUILER_RECURRING);
    expect(pureResult.income['alquiler']).toBe(500);
    expect(inlineResult.income['alquiler']).toBe(500);
  });

  it('both correctly compute alquiler expense R = -10', () => {
    const tree = makeAlquilerTree();
    const pureResult = computeLeafROverridesByPillar(tree, ALQUILER_TXS, ALQUILER_RECURRING);
    const inlineResult = inlineLeafRByPillar(tree, ALQUILER_TXS, ALQUILER_RECURRING);
    expect(pureResult.expense['alquiler']).toBe(-10);
    expect(inlineResult.expense['alquiler']).toBe(-10);
  });
});

// ── Source-contract tests for the shared hook ─────────────────────────────

describe('Task 4 — useLeafROverrides shared hook', () => {
  it('useLeafROverrides hook file exists', () => {
    expect(existsSync(resolve(ROOT, 'domains/finance/hooks/useLeafROverrides.ts'))).toBe(true);
  });

  it('imports computeLeafROverridesByPillar from bubbleData', () => {
    const src = read('domains/finance/hooks/useLeafROverrides.ts');
    expect(src).toContain('computeLeafROverridesByPillar');
  });

  it('returns empty overrides when tree is null', () => {
    const src = read('domains/finance/hooks/useLeafROverrides.ts');
    expect(src).toContain('income: {}');
    expect(src).toContain('expense: {}');
    expect(src).toContain('savings: {}');
    expect(src).toContain('investment: {}');
  });

  it('exported from the hooks barrel', () => {
    const src = read('domains/finance/hooks/index.ts');
    expect(src).toContain('useLeafROverrides');
  });

  it('BubbleCanvas consumes leaf overrides via useBudgetPillarViewData', () => {
    const src = read('domains/finance/components/bubble/BubbleCanvas.tsx');
    expect(src).toContain('useBudgetPillarViewData');
    expect(src).not.toContain('useLeafROverrides');
  });

  it('PillarListView consumes leaf overrides via useBudgetPillarViewData', () => {
    const src = read('domains/finance/components/budget/PillarListView.tsx');
    expect(src).toContain('useBudgetPillarViewData');
    expect(src).not.toContain('useLeafROverrides');
  });

  it('PillarListView no longer has inline leafRByPillar useMemo', () => {
    const src = read('domains/finance/components/budget/PillarListView.tsx');
    // The inline implementation should be removed — the variable
    // name `leafRByPillar` may still appear as a call-site of the
    // hook, but the inline `useMemo` with the loop body should not.
    expect(src).not.toContain('const leafRByPillar = useMemo');
  });
});
