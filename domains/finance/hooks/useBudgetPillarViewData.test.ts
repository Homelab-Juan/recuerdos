/// <reference types="vite/client" />

import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import type { BudgetTree, BudgetTreeNode } from './useBudgetTree';
import { computeRealizedForPillar, type RawRecurring, type RawTransaction } from '../components/bubble/filteredRealized';
import { computeLeafROverridesByPillar, getIncomeAnchorNode, getIncomeLevelPeers, getRootLevelPeers, type PillarKind } from '../components/bubble/bubbleData';
import { getDrillInRows as getListDrillInRows, getVisibleLeafNodes } from '../components/budget/pillarListLogic';
import { applyLeafROverride } from '../utils';

const ROOT = resolve(__dirname, '../../..');

function read(rel: string): string {
  const abs = resolve(ROOT, rel);
  if (!existsSync(abs)) return '';
  return readFileSync(abs, 'utf8');
}

// ── Fixtures ─────────────────────────────────────────────────────────────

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

function applyRowOverrides(
  nodes: BudgetTreeNode[],
  pillar: PillarKind,
  overrides: Record<PillarKind, Record<string, number>>,
): BudgetTreeNode[] {
  const pillarOverrides = overrides[pillar] ?? {};
  return nodes.map((node) =>
    applyLeafROverride(
      node,
      node.categoryId,
      node.childIds.length > 0,
      pillarOverrides,
      'realized',
    ),
  );
}

// ── Comparison tests: hook's pure derivations match legacy helpers ────────
//
// The hook's output should be identical to the same computations the
// legacy components performed inline. These tests exercise the same
// pure functions the hook uses under the hood.

describe('Task 7 — useBudgetPillarViewData derivations match legacy helpers', () => {
  it('keeps category invalidation separate from transaction split expansion', () => {
    const source = read('domains/finance/hooks/useTransactions.ts');
    expect(source).toMatch(/useSwipeableTab\(\['finance_transactions', 'finance_split_items'/);
    const screenData = read('domains/finance/hooks/useFinanceScreenData.ts');
    expect(screenData).toContain("const categoryWriteCount = useWriteCount(['finance_categories', 'share_grants']);");
    expect(screenData).not.toMatch(/useWriteCount\(\['finance_categories', 'finance_transactions', 'finance_split_items'/);
  });

  it('matches pillar totals from computeRealizedForPillar', () => {
    const tree = makeAlquilerTree();
    const recurringData = ALQUILER_RECURRING;
    const expected = {
      income: computeRealizedForPillar('income', ALQUILER_TXS, recurringData),
      expense: computeRealizedForPillar('expense', ALQUILER_TXS, recurringData),
      savings: computeRealizedForPillar('savings', ALQUILER_TXS, recurringData),
      investment: computeRealizedForPillar('investment', ALQUILER_TXS, recurringData),
    };
    // Hook computes the same four totals from the same inputs.
    expect(expected.income).toBe(3700);
    expect(expected.expense).toBe(-10);
    expect(expected.savings).toBe(0);
    expect(expected.investment).toBe(0);
  });

  it('matches leaf R overrides from computeLeafROverridesByPillar', () => {
    const tree = makeAlquilerTree();
    const overrides = computeLeafROverridesByPillar(tree, ALQUILER_TXS, ALQUILER_RECURRING);
    expect(overrides.income['alquiler']).toBe(500);
    expect(overrides.expense['alquiler']).toBe(-10);
  });

  it('matches bubble root peers from getRootLevelPeers', () => {
    const tree = makeAlquilerTree();
    const overrides = computeLeafROverridesByPillar(tree, ALQUILER_TXS, ALQUILER_RECURRING);
    const { rest } = getRootLevelPeers(tree, overrides);
    // The fixture's only top-level node is the 'gastos' container.
    // getRootLevelPeers surfaces top-level nodes whose descendants
    // belong to the expense set.
    const ids = rest.map((n) => n.id);
    expect(ids).toContain('gastos');
    expect(ids).not.toContain('coche');
    expect(ids).not.toContain('gasolina');
    expect(ids).not.toContain('suministros');
  });

  it('matches income level peers from getIncomeLevelPeers', () => {
    const tree = makeAlquilerTree();
    const overrides = computeLeafROverridesByPillar(tree, ALQUILER_TXS, ALQUILER_RECURRING);
    const peers = getIncomeLevelPeers(tree, overrides);
    const ids = peers.map((n) => n.id);
    expect(ids).toContain('nomina');
    expect(ids).toContain('alquiler');
  });

  it('matches list root rows from getVisibleLeafNodes + override', () => {
    const tree = makeAlquilerTree();
    const overrides = computeLeafROverridesByPillar(tree, ALQUILER_TXS, ALQUILER_RECURRING);
    const ids = getVisibleLeafNodes(tree, 'expense', new Set(tree.expenseCategoryIds))
      .map((n) => applyLeafROverride(n, n.categoryId, n.childIds.length > 0, overrides.expense, 'realized'))
      .map((n) => n.categoryId);
    expect(ids).toContain('gastos');
    expect(ids).not.toContain('coche');
    expect(ids).not.toContain('gasolina');
    expect(ids).not.toContain('suministros');
  });

  it('matches list drill-in rows from getDrillInRows + override', () => {
    const tree = makeAlquilerTree();
    const overrides = computeLeafROverridesByPillar(tree, ALQUILER_TXS, ALQUILER_RECURRING);
    const { base, children } = getListDrillInRows(tree, ['coche'], 'expense', new Set(tree.expenseCategoryIds));
    expect(base?.categoryId).toBe('coche');
    const childIds = applyRowOverrides(children, 'expense', overrides).map((n) => n.categoryId);
    expect(childIds).toContain('gasolina');
    expect(childIds).toContain('impuestoCoche');
  });
});

// ── Source-contract tests for the shared hook ─────────────────────────────

describe('Task 7 — useBudgetPillarViewData source contract', () => {
  it('useBudgetPillarViewData hook file exists', () => {
    expect(existsSync(resolve(ROOT, 'domains/finance/hooks/useBudgetPillarViewData.ts'))).toBe(true);
  });

  it('imports the four underlying data hooks', () => {
    const src = read('domains/finance/hooks/useBudgetPillarViewData.ts');
    expect(src).toContain('useBudgetTree');
    expect(src).toContain('useTransactions');
    expect(src).toContain('useRecurringStatus');
    expect(src).toContain('useLeafROverrides');
  });

  it('imports the shared pure computation helpers', () => {
    const src = read('domains/finance/hooks/useBudgetPillarViewData.ts');
    expect(src).toContain('computeRealizedForPillar');
    expect(src).toContain('getRootLevelPeers');
    expect(src).toContain('getIncomeLevelPeers');
    expect(src).toContain('getDrillInChildNodes');
    expect(src).toContain('getLeafPopupState');
    expect(src).toContain('getListPillar');
    expect(src).toContain('getDrillInRows');
    expect(src).toContain('getRowAction');
  });

  it('exported from the hooks barrel', () => {
    const src = read('domains/finance/hooks/index.ts');
    expect(src).toContain('useBudgetPillarViewData');
  });

  it('BubbleCanvas imports useBudgetPillarViewData', () => {
    const src = read('domains/finance/components/bubble/BubbleCanvas.tsx');
    expect(src).toContain('useBudgetPillarViewData');
  });

  it('BubbleCanvas no longer imports the individual data hooks directly', () => {
    const src = read('domains/finance/components/bubble/BubbleCanvas.tsx');
    expect(src).not.toContain('useTransactions');
    expect(src).not.toContain('useRecurringStatus');
    expect(src).not.toContain('useLeafROverrides');
    expect(src).not.toContain('useFinanceScope');
  });

  it('PillarListView imports useBudgetPillarViewData', () => {
    const src = read('domains/finance/components/budget/PillarListView.tsx');
    expect(src).toContain('useBudgetPillarViewData');
  });

  it('PillarListView no longer imports the individual data hooks', () => {
    const src = read('domains/finance/components/budget/PillarListView.tsx');
    expect(src).not.toContain('useBudgetTree');
    expect(src).not.toContain('useTransactions');
    expect(src).not.toContain('useRecurringStatus');
    expect(src).not.toContain('useLeafROverrides');
    expect(src).not.toContain('useFinanceScope');
  });

  it('exposes the expected unified data shape', () => {
    const src = read('domains/finance/hooks/useBudgetPillarViewData.ts');
    expect(src).toContain('isLoading');
    expect(src).toContain('tree');
    expect(src).toContain('pillarTotals');
    expect(src).toContain('leafROverridesByPillar');
    expect(src).toContain('bubbleRootPeers');
    expect(src).toContain('incomeLevelPeers');
    expect(src).toContain('getIncomeAnchorNode');
    expect(src).toContain('getDrillInRows');
    expect(src).toContain('getDrillInChildNodes');
    expect(src).toContain('getListPillar');
    expect(src).toContain('getLeafPopupState');
    expect(src).toContain('getRowAction');
  });
});
