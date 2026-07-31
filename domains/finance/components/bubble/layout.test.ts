/// <reference types="vite/client" />

import { describe, expect, it } from 'vitest';

import {
  layoutBubbleLevel,
  MAX_VISIBLE_PEERS,
  type BubbleNode,
  treeNodeToBubble,
} from './layout';

function makeNode(args: {
  id: string;
  name: string;
  P: number;
  R?: number;
  color?: string;
  hasChildren?: boolean;
  pillar?: 'income' | 'expense' | 'savings' | 'investment';
  isPinned?: boolean;
  pinnedSlot?: 'investment' | 'savings';
}): BubbleNode {
  return {
    id: args.id,
    name: args.name,
    P: args.P,
    R: args.R ?? 0,
    color: args.color ?? '#a89c89',
    hasChildren: args.hasChildren ?? false,
    pillar: args.pillar,
    ...(args.isPinned ? { isPinned: true } : {}),
    ...(args.pinnedSlot ? { pinnedSlot: args.pinnedSlot } : {}),
  };
}

describe('layoutBubbleLevel', () => {
  it('places the center bubble at the fixed screen position', () => {
    const layout = layoutBubbleLevel({
      canvasW: 390,
      canvasH: 520,
      pinned: [],
      rest: [],
    });
    // Center: x = 0.5 * canvasW = 195, y = 0.42 * canvasH = 218.4
    expect(layout.center.x).toBeCloseTo(195, 1);
    expect(layout.center.y).toBeCloseTo(218.4, 1);
  });

  it('places pinned Inversiones and Ahorros on the horizontal axis at band1', () => {
    const pinned = [
      makeNode({
        id: 'inv',
        name: 'Inversiones',
        P: 50,
        isPinned: true,
        pinnedSlot: 'investment',
      }),
      makeNode({
        id: 'ah',
        name: 'Ahorros',
        P: 200,
        isPinned: true,
        pinnedSlot: 'savings',
      }),
    ];
    const layout = layoutBubbleLevel({
      canvasW: 390,
      canvasH: 520,
      pinned,
      rest: [],
    });
    expect(layout.peers).toHaveLength(2);
    const inv = layout.peers.find((p) => p.node.id === 'inv')!;
    const ah = layout.peers.find((p) => p.node.id === 'ah')!;
    // Both at y = cy, on opposite sides of the center.
    expect(inv.y).toBeCloseTo(layout.center.y, 1);
    expect(ah.y).toBeCloseTo(layout.center.y, 1);
    expect(inv.x).toBeLessThan(layout.center.x);
    expect(ah.x).toBeGreaterThan(layout.center.x);
    // Both in band1.
    expect(inv.band).toBe(1);
    expect(ah.band).toBe(1);
  });

  it('places the largest non-pinned peer close to the center (band1)', () => {
    const rest = [
      makeNode({ id: 'casa', name: 'Casa', P: 300, hasChildren: true }),
      makeNode({ id: 'gas', name: 'Gasolina', P: 40 }),
      makeNode({ id: 'itv', name: 'ITV', P: 30 }),
      makeNode({ id: 'hormiga', name: 'Gasto hormiga', P: 25 }),
    ];
    const layout = layoutBubbleLevel({
      canvasW: 390,
      canvasH: 520,
      pinned: [],
      rest,
    });
    const casa = layout.peers.find((p) => p.node.id === 'casa')!;
    // Casa is the largest non-pinned peer; it should be in band1.
    expect(casa.band).toBe(1);
    // Its radius is the maximum.
    expect(casa.r).toBeGreaterThanOrEqual(
      layout.peers.find((p) => p.node.id === 'gas')!.r,
    );
  });

  it('produces an irregular scatter, not a single uniform ring', () => {
    // Build a varied set of 6 peers (fits within MAX_VISIBLE_PEERS so
    // no overflow); verify that the standard deviation of distances
    // from the center is meaningful (i.e. the layout is NOT a
    // uniform ring).
    const rest = [
      makeNode({ id: 'c1', name: 'Casa', P: 200, hasChildren: true }),
      makeNode({ id: 'c2', name: 'ITV', P: 30 }),
      makeNode({ id: 'c3', name: 'Gasolina', P: 40 }),
      makeNode({ id: 'c4', name: 'Gasto hormiga', P: 25 }),
      makeNode({ id: 'c5', name: 'Ocio', P: 60 }),
      makeNode({ id: 'c6', name: 'Mascotas', P: 35 }),
    ];
    const layout = layoutBubbleLevel({
      canvasW: 390,
      canvasH: 520,
      pinned: [],
      rest,
    });
    expect(layout.peers).toHaveLength(6);
    const dists = layout.peers.map((p) => {
      const dx = p.x - layout.center.x;
      const dy = p.y - layout.center.y;
      return Math.sqrt(dx * dx + dy * dy);
    });
    const mean = dists.reduce((s, d) => s + d, 0) / dists.length;
    const variance =
      dists.reduce((s, d) => s + (d - mean) * (d - mean), 0) / dists.length;
    const std = Math.sqrt(variance);
    // Sanity: standard deviation is non-trivial (i.e. layout is
    // not all at the same distance).
    expect(std).toBeGreaterThan(10);
  });

  it('collapses remainder into "+N más" past MAX_VISIBLE_PEERS', () => {
    const rest = Array.from({ length: 12 }, (_, i) =>
      makeNode({ id: `c${i}`, name: `Cat ${i}`, P: 100 - i * 5 }),
    );
    const layout = layoutBubbleLevel({
      canvasW: 390,
      canvasH: 520,
      pinned: [],
      rest,
    });
    // Visible: MAX_VISIBLE_PEERS (7) — 1 (overflow slot) = 6 real
    // peers, plus 1 overflow bubble = 7 total.
    expect(layout.peers).toHaveLength(MAX_VISIBLE_PEERS);
    const overflow = layout.peers.find((p) => p.node.isOverflow);
    expect(overflow).toBeTruthy();
    expect(overflow!.node.name).toMatch(/^\+\d+ más$/);
    // The overflow bubble holds the rest.
    expect(overflow!.node.overflowItems).toBeDefined();
    expect(overflow!.node.overflowItems!.length).toBe(
      rest.length - (MAX_VISIBLE_PEERS - 1),
    );
  });

  it('handles the empty case (no peers) without crashing', () => {
    const layout = layoutBubbleLevel({
      canvasW: 390,
      canvasH: 520,
      pinned: [],
      rest: [],
    });
    expect(layout.peers).toHaveLength(0);
    expect(layout.center.r).toBeGreaterThan(0);
  });

  it('never lets peers overlap each other or the center', () => {
    // Set up a small but representative set: 1 pinned (savings),
    // 4 non-pinned (1 large expense, 3 small expenses). The packer
    // should place them so no two bubbles touch.
    const pinned = [
      makeNode({
        id: 'p1',
        name: 'Ahorros',
        P: 200,
        isPinned: true,
        pinnedSlot: 'savings',
      }),
    ];
    const rest = [
      makeNode({ id: 'r1', name: 'Casa', P: 300, hasChildren: true }),
      makeNode({ id: 'r2', name: 'ITV', P: 30 }),
      makeNode({ id: 'r3', name: 'Gasolina', P: 40 }),
      makeNode({ id: 'r4', name: 'Gasto hormiga', P: 25 }),
    ];
    const layout = layoutBubbleLevel({
      canvasW: 390,
      canvasH: 520,
      pinned,
      rest,
    });
    // Collect every bubble (peers + center) for pairwise distance
    // checks. The center sentinel isn't returned, so we add it
    // back manually.
    const all: { id: string; x: number; y: number; r: number }[] = [
      { id: 'center', x: layout.center.x, y: layout.center.y, r: layout.center.r },
      ...layout.peers.map((p) => ({
        id: p.node.id,
        x: p.x,
        y: p.y,
        r: p.r,
      })),
    ];
    // Pairwise distance must be >= sum of radii (no overlap).
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        const a = all[i];
        const b = all[j];
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        const minDist = a.r + b.r;
        // Allow a tiny floating-point tolerance.
        expect(dist).toBeGreaterThanOrEqual(minDist - 0.5);
      }
    }
    // Also: every peer must be at least the bubble-gap from the
    // canvas edge (so the layout is "loose", not pushed against
    // the edge).
    for (const p of layout.peers) {
      expect(p.x).toBeGreaterThanOrEqual(p.r);
      expect(p.x).toBeLessThanOrEqual(390 - p.r);
      expect(p.y).toBeGreaterThanOrEqual(p.r);
      expect(p.y).toBeLessThanOrEqual(520 - p.r);
    }
  });

  it('returns a tiny center on a near-zero canvas without crashing', () => {
    const layout = layoutBubbleLevel({
      canvasW: 5,
      canvasH: 5,
      pinned: [],
      rest: [],
    });
    // The minimum center radius is 50, but the function returns r=0
    // on near-zero canvas to signal "no layout".
    expect(layout.center.r).toBe(0);
  });

  it('places a "‹ menos" collapse bubble when overflow is expanded in place', () => {
    const rest = [
      makeNode({ id: 'a', name: 'A', P: 100 }),
      makeNode({ id: 'b', name: 'B', P: 50 }),
      makeNode({ id: 'c', name: 'C', P: 30 }),
    ];
    const layout = layoutBubbleLevel({
      canvasW: 390,
      canvasH: 520,
      pinned: [],
      rest,
      overflowExpandedItems: rest,
    });
    const collapse = layout.peers.find((p) => p.node.isCollapse);
    expect(collapse).toBeTruthy();
    expect(collapse!.node.name).toBe('‹ menos');
  });
});

describe('treeNodeToBubble', () => {
  it('skips empty containers (no planned, no realized, no children)', () => {
    const result = treeNodeToBubble({
      categoryId: 'x',
      parentId: undefined,
      name: 'Vacío',
      color: '#fff',
      icon: undefined,
      isLeaf: true,
      pillar: undefined,
      planned: 0,
      realized: 0,
      childIds: [],
      isContainer: true,
    });
    expect(result).toBeNull();
  });

  it('keeps a category with planned > 0', () => {
    const result = treeNodeToBubble({
      categoryId: 'x',
      parentId: undefined,
      name: 'Casa',
      color: '#c97b5a',
      icon: undefined,
      isLeaf: false,
      pillar: 'expense',
      planned: 90,
      realized: 0,
      childIds: ['a', 'b'],
      isContainer: false,
    });
    expect(result).not.toBeNull();
    expect(result!.P).toBe(90);
    expect(result!.hasChildren).toBe(true);
  });

  it('keeps a category with realized != 0 even if planned is 0', () => {
    const result = treeNodeToBubble({
      categoryId: 'x',
      parentId: undefined,
      name: 'Spontaneous',
      color: '#fff',
      icon: undefined,
      isLeaf: true,
      pillar: 'expense',
      planned: 0,
      realized: -15,
      childIds: [],
      isContainer: false,
    });
    expect(result).not.toBeNull();
    // `P` is the raw planned amount — can be 0 for budget-less
    // categories with expenses. The size map (sizeAmount) is
    // what keeps the bubble visible.
    expect(result!.P).toBe(0);
    expect(result!.R).toBe(-15);
    expect(result!.sizeAmount).toBeGreaterThanOrEqual(1);
  });

  it('uses sizeAmount for sizing so budget-less categories with expenses still render visibly', () => {
    const result = treeNodeToBubble({
      categoryId: 'budgetless',
      parentId: undefined,
      name: 'Spontaneous',
      color: '#fff',
      icon: undefined,
      isLeaf: true,
      pillar: 'expense',
      planned: 0,
      realized: -50,
      childIds: [],
      isContainer: false,
    });
    expect(result).not.toBeNull();
    expect(result!.P).toBe(0);
    // sizeAmount should be max(P, |R|, 1) = max(0, 50, 1) = 50.
    expect(result!.sizeAmount).toBe(50);
  });

  it('marks a pinned category as isPinned with the slot tag', () => {
    const result = treeNodeToBubble(
      {
        categoryId: 'inv',
        parentId: undefined,
        name: 'Inversiones',
        color: '#d9a441',
        icon: undefined,
        isLeaf: false,
        pillar: 'investment',
        planned: 50,
        realized: 0,
        childIds: ['a'],
        isContainer: false,
      },
      undefined,
      { slot: 'investment' },
    );
    expect(result!.isPinned).toBe(true);
    expect(result!.pinnedSlot).toBe('investment');
  });

  it('scopes P/R to the requested pillar via byPillar (mixed-parent bug)', () => {
    // Calderon: raw planned/realized are the SIGNED cross-pillar
    // net (450 income − 44.13 expense = 405.87). With pillar
    // 'expense' the bubble must show only the expense side.
    const result = treeNodeToBubble(
      {
        categoryId: 'calderon',
        parentId: undefined,
        name: 'Calderon',
        color: '#123456',
        icon: undefined,
        isLeaf: false,
        pillar: 'expense',
        planned: 405.87,
        realized: 405.87,
        childIds: ['alquiler', 'comunidad'],
        isContainer: true,
        byPillar: {
          income: { planned: 450, realized: 450 },
          expense: { planned: -44.13, realized: -44.13 },
          savings: { planned: 0, realized: 0 },
          investment: { planned: 0, realized: 0 },
        },
      },
      'expense',
    );
    expect(result).not.toBeNull();
    expect(result!.P).toBeCloseTo(-44.13, 5);
    expect(result!.R).toBeCloseTo(-44.13, 5);
    expect(result!.sizeAmount).toBeCloseTo(44.13, 5);
  });

  it('falls back to the raw signed P/R when byPillar is absent', () => {
    // Test fixtures / synthetic nodes without `byPillar` keep the
    // previous behavior (raw `planned`/`realized`).
    const result = treeNodeToBubble(
      {
        categoryId: 'legacy',
        parentId: undefined,
        name: 'Legacy',
        color: '#fff',
        icon: undefined,
        isLeaf: false,
        pillar: 'expense',
        planned: 405.87,
        realized: 405.87,
        childIds: ['a'],
        isContainer: false,
      },
      'expense',
    );
    expect(result).not.toBeNull();
    expect(result!.P).toBeCloseTo(405.87, 5);
    expect(result!.R).toBeCloseTo(405.87, 5);
  });

  it('never places two bubbles that overlap (coche/casa collision bug)', () => {
    // Reproduces the user-reported bug where coche and casa
    // bubbles were rendered on top of each other. The old
    // fallback placed a bubble at a fixed position without
    // checking overlap. The spiral fallback must find a
    // non-overlapping spot or skip the bubble entirely.
    const rest = [
      makeNode({ id: 'casa', name: 'Casa', P: 400, hasChildren: true }),
      makeNode({ id: 'coche', name: 'Coche', P: 350, hasChildren: true }),
      makeNode({ id: 'gas', name: 'Gasolina', P: 40 }),
      makeNode({ id: 'itv', name: 'ITV', P: 30 }),
      makeNode({ id: 'hormiga', name: 'Gasto hormiga', P: 25 }),
      makeNode({ id: 'ocio', name: 'Ocio', P: 60 }),
    ];
    const layout = layoutBubbleLevel({
      canvasW: 390,
      canvasH: 520,
      pinned: [],
      rest,
    });
    // Verify no two placed bubbles overlap (center-to-center
    // distance must be >= r1 + r2 + BUBBLE_GAP for every pair).
    for (let i = 0; i < layout.peers.length; i++) {
      for (let j = i + 1; j < layout.peers.length; j++) {
        const a = layout.peers[i];
        const b = layout.peers[j];
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        const minDist = a.r + b.r + 12; // BUBBLE_GAP
        expect(dist).toBeGreaterThanOrEqual(minDist);
      }
    }
    // Also verify no peer overlaps the center bubble.
    for (const p of layout.peers) {
      const dx = p.x - layout.center.x;
      const dy = p.y - layout.center.y;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const minDist = p.r + layout.center.r + 12;
      expect(dist).toBeGreaterThanOrEqual(minDist);
    }
  });
});
