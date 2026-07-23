/// <reference types="vite/client" />

import { describe, expect, it } from 'vitest';

import { applyLeafROverride, hasDescendantInSet } from './budgetCalculations';

// ── BubbleNode fixture ───────────────────────────────────────────────────
type BubbleNode = {
  id: string;
  name: string;
  P: number;
  R: number;
  color: string;
  hasChildren: boolean;
  sizeAmount: number;
};

function bubbleNode(args: Partial<BubbleNode> & { id: string }): BubbleNode {
  return {
    id: args.id,
    name: args.name ?? 'Test',
    P: args.P ?? 0,
    R: args.R ?? 0,
    color: args.color ?? '#000000',
    hasChildren: args.hasChildren ?? false,
    sizeAmount: args.sizeAmount ?? 0,
  };
}

// ── BudgetTreeNode fixture ─────────────────────────────────────────────────
type BudgetTreeNode = {
  categoryId: string;
  parentId: string | undefined;
  name: string;
  color: string;
  icon: string | undefined;
  isLeaf: boolean;
  pillar: 'income' | 'expense' | 'savings' | 'investment' | undefined;
  planned: number;
  realized: number;
  childIds: string[];
  isContainer: boolean;
};

function budgetTreeNode(
  args: Partial<BudgetTreeNode> & { categoryId: string },
): BudgetTreeNode {
  const childIds = args.childIds ?? [];
  return {
    categoryId: args.categoryId,
    parentId: args.parentId ?? undefined,
    name: args.name ?? 'Test',
    color: args.color ?? '#000000',
    icon: undefined,
    isLeaf: args.isLeaf ?? childIds.length === 0,
    pillar: args.pillar ?? 'expense',
    planned: args.planned ?? 0,
    realized: args.realized ?? 0,
    childIds,
    isContainer: args.isContainer ?? false,
  };
}

// ── applyLeafROverride ─────────────────────────────────────────────────────

describe('applyLeafROverride', () => {
  it('applies the override for a real leaf with matching id (BubbleNode)', () => {
    const node = bubbleNode({ id: 'alquiler', R: 45 });
    const result = applyLeafROverride(
      node,
      node.id,
      node.hasChildren,
      { alquiler: -10 },
      'R',
    );
    expect(result.R).toBe(-10);
  });

  it('applies the override for a real leaf with matching id (BudgetTreeNode)', () => {
    const node = budgetTreeNode({ categoryId: 'alquiler', realized: 45 });
    const result = applyLeafROverride(
      node,
      node.categoryId,
      node.childIds.length > 0,
      { alquiler: -10 },
      'realized',
    );
    expect(result.realized).toBe(-10);
  });

  it('skips the override for a node with children', () => {
    const node = budgetTreeNode({
      categoryId: 'coche',
      realized: -55,
      childIds: ['gasolina', 'impuestoCoche'],
    });
    const result = applyLeafROverride(
      node,
      node.categoryId,
      node.childIds.length > 0,
      { coche: -5 },
      'realized',
    );
    expect(result.realized).toBe(-55);
    expect(result).toBe(node);
  });

  it('falls back to the original value when no override exists', () => {
    const node = budgetTreeNode({ categoryId: 'nomina', realized: 3200 });
    const result = applyLeafROverride(
      node,
      node.categoryId,
      node.childIds.length > 0,
      {},
      'realized',
    );
    expect(result.realized).toBe(3200);
    expect(result).toBe(node);
  });

  it('does not mutate the input node', () => {
    const node = budgetTreeNode({ categoryId: 'alquiler', realized: 45 });
    applyLeafROverride(
      node,
      node.categoryId,
      node.childIds.length > 0,
      { alquiler: -10 },
      'realized',
    );
    expect(node.realized).toBe(45);
  });

  it('returns the same reference for a node with children', () => {
    const node = bubbleNode({
      id: 'coche',
      R: -55,
      hasChildren: true,
      sizeAmount: 55,
    });
    const result = applyLeafROverride(
      node,
      node.id,
      node.hasChildren,
      { coche: -5 },
      'R',
    );
    expect(result).toBe(node);
  });
});

// ── hasDescendantInSet ─────────────────────────────────────────────────────

function makeTreeWithNodes(nodes: BudgetTreeNode[]) {
  const byCategoryId: Record<string, BudgetTreeNode> = {};
  for (const n of nodes) byCategoryId[n.categoryId] = n;
  return {
    monthKey: '2026-06',
    today: '2026-06-21',
    nodes,
    byCategoryId,
    incomeCategoryIds: [] as string[],
    expenseCategoryIds: [] as string[],
    isEmpty: false,
  };
}

describe('hasDescendantInSet', () => {
  it('returns true when the node itself is in the set', () => {
    const gastos = budgetTreeNode({
      categoryId: 'gastos',
      childIds: ['coche'],
    });
    const tree = makeTreeWithNodes([gastos]);
    expect(hasDescendantInSet(gastos, tree, new Set(['gastos']))).toBe(true);
  });

  it('returns true when a direct child is in the set', () => {
    const gastos = budgetTreeNode({
      categoryId: 'gastos',
      childIds: ['coche'],
    });
    const coche = budgetTreeNode({
      categoryId: 'coche',
      parentId: 'gastos',
      childIds: [],
    });
    const tree = makeTreeWithNodes([gastos, coche]);
    expect(hasDescendantInSet(gastos, tree, new Set(['coche']))).toBe(true);
  });

  it('returns true when a nested descendant is in the set', () => {
    const gastos = budgetTreeNode({
      categoryId: 'gastos',
      childIds: ['coche'],
    });
    const coche = budgetTreeNode({
      categoryId: 'coche',
      parentId: 'gastos',
      childIds: ['gasolina'],
    });
    const gasolina = budgetTreeNode({
      categoryId: 'gasolina',
      parentId: 'coche',
      childIds: [],
    });
    const tree = makeTreeWithNodes([gastos, coche, gasolina]);
    expect(hasDescendantInSet(gastos, tree, new Set(['gasolina']))).toBe(true);
  });

  it('returns false when neither the node nor any descendant is in the set', () => {
    const gastos = budgetTreeNode({
      categoryId: 'gastos',
      childIds: ['coche'],
    });
    const coche = budgetTreeNode({
      categoryId: 'coche',
      parentId: 'gastos',
      childIds: [],
    });
    const tree = makeTreeWithNodes([gastos, coche]);
    expect(hasDescendantInSet(gastos, tree, new Set(['alquiler']))).toBe(false);
  });

  it('handles cycles without hanging', () => {
    const a = budgetTreeNode({
      categoryId: 'a',
      childIds: ['b'],
    });
    const b = budgetTreeNode({
      categoryId: 'b',
      parentId: 'a',
      childIds: ['a'],
    });
    const tree = makeTreeWithNodes([a, b]);
    expect(hasDescendantInSet(a, tree, new Set(['x']))).toBe(false);
  });
});


