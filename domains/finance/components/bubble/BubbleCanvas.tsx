// ── Bubble canvas ──────────────────────────────────────────────────────────
//
// Root of the redesigned budget bubble view. Owns the navigation
// stack, the per-level layout, and the drill-in/out transition (M4).
//
// M2 brought the static layout. M4 adds a single shared
// `transition` SharedValue that drives one continuous motion: peers
// fade out, the old center fades out, the tapped bubble scales +
// translates from its peer-slot to the fixed CENTER coordinate, the
// new center fades in, and the new children stagger in.
//
// The "Ingresos" anchored center is synthesized in this component
// (the engine doesn't emit a node for it because it's a pillar-level
// aggregate, not a category). At every drill depth the active node
// is the one in the center slot.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import {
  Easing,
  runOnJS,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { t } from '@/i18n';
import { useCachedQuery } from '@/hooks/useCachedQuery';
import { api } from '@/lib/convex/queries';
import { Body } from '@/ui/components';

import { useFinanceScope, useTransactions } from '../../hooks';
import { useBudgetTree, type BudgetTreeNode } from '../../hooks/useBudgetTree';
import { Bubble, type BubbleSlot } from './Bubble';
import { BubbleBreadcrumb } from './BubbleBreadcrumb';
import {
  computeRealizedForCategoryPillar,
  computeRealizedForPillar,
} from './filteredRealized';
import {
  layoutBubbleLevel,
  treeNodeToBubble,
  type BubbleNode,
  type Layout,
} from './layout';
import { TransactionsSheet } from './TransactionsSheet';

const ROOT_CENTER_NAME = 'Ingresos';
const ROOT_CENTER_COLOR = '#7c9070';
const TRANSITION_MS = 460;

export type BubbleCanvasProps = {
  monthKey: string;
  /** Called when the user taps the pencil icon in the popup. */
  onEditBudget?: (categoryId: string) => void;
};

type ActiveNode = {
  name: string;
  color: string;
  P: number;
  R: number;
  childCount: number;
};

type RenderedBubble = {
  /** React key. Stable across transitions for matched bubbles. */
  key: string;
  node: BubbleNode;
  x: number;
  y: number;
  r: number;
  slot: BubbleSlot;
  index: number;
  /**
   * The role this bubble plays in the current transition (or
   * 'static' when not transitioning). Used by the Bubble component
   * to pick the right interpolation curve.
   */
  role:
    | 'static'
    | 'fading-out' // an old-level peer that's going away
    | 'old-center' // the previous center
    | 'tapped' // the peer that's moving to the center
    | 'new-center' // the new center
    | 'fading-in'; // a new child
};

// Override the engine's per-node R for leaf bubbles with the
// pillar-scoped total computed from the same data the popup
// uses. One function, one way.
function applyLeafROverride(
  node: BubbleNode,
  overrides: Record<string, number>,
): BubbleNode {
  if (node.hasChildren) return node;
  const override = overrides[node.id];
  if (override === undefined) return node;
  return { ...node, R: override };
}

export function BubbleCanvas({ monthKey, onEditBudget }: BubbleCanvasProps) {
  const { tree, isLoading } = useBudgetTree(monthKey);
  // Subscribe to the SAME data sources the popup uses
  // (TransactionsSheet), so the Ingresos center bubble's R
  // is computed by the SAME `sumFilteredRealized` function
  // on the SAME inputs. No second way of calculating the
  // same thing.
  const { getScopeQueryParams } = useFinanceScope();
  const scopeQueryParams = useMemo(
    () => getScopeQueryParams(),
    [getScopeQueryParams],
  );
  const { transactions } = useTransactions({ monthKey });
  const recurringStatus: any = useCachedQuery(
    api['finance/recurring'].listRecurring,
    { ...scopeQueryParams, monthKey },
  );
  const [path, setPath] = useState<BudgetTreeNode[]>([]);
  const [overflowExpanded, setOverflowExpanded] = useState<
    BubbleNode[] | null
  >(null);
  // M5: the popup is controlled here. `kind` is 'leaf' for a single
  // category or 'aggregate' for the active node's full subtree.
  // `targetCategoryIds` is an explicit override for the category
  // set the popup should list — used at the root center where
  // the "Ingresos" anchor is synthetic and the popup should
  // include every leaf of the active pillar (Nomina, Alquiler,
  // freelance, etc.) rather than just the anchor's descendants
  // (which would be none for a leaf anchor).
  const [popup, setPopup] = useState<
    | null
    | {
        categoryId: string;
        categoryName: string;
        color: string;
        realized: number;
        planned: number;
        aggregate: boolean;
        targetCategoryIds?: string[];
        pillar?: 'income' | 'expense' | 'savings' | 'investment';
      }
  >(null);

  // M4 transition state. When `drillTarget !== null`, the canvas is
  // mid-drill and renders both the previous and new levels. Once the
  // transition completes, the path is committed and the new level
  // is the only thing rendered.
  const transition = useSharedValue(1); // 1 = settled, 0..1 = animating
  const [drillTarget, setDrillTarget] = useState<{
    tappedId: string;
    /** The peer-slot rect of the tapped bubble, captured at tap time. */
    startRect: { x: number; y: number; r: number };
    /** The center rect of the new center bubble. */
    endRect: { x: number; y: number; r: number };
    /** The previous level's layout (peers + center). */
    prevLevel: RenderedBubble[];
    /** The new level's layout (peers + center). */
    nextLevel: RenderedBubble[];
    /** The previous active node. */
    prevActive: ActiveNode;
  } | null>(null);

  // Snapshot the previous level when a drill begins. We keep the
  // current path + layout in refs so we can render them as the
  // "previous" state during the transition.
  const currentLevelRef = useRef<{
    layout: Layout;
    active: ActiveNode;
    bubbles: RenderedBubble[];
  } | null>(null);

  // ── Build the per-drill-level peer set ──────────────────────────────

  // Per-leaf R override. The engine's per-node R is the SIGNED
  // sum across ALL pillars — wrong for a mixed-pillar leaf like
  // `alquiler` (has +50 income and -5 expense → engine R = 40,
  // but the leaf popup filters to the leaf's pillar and shows
  // only the matching side, e.g. -10 for expenses). This Map
  // overrides the engine R for leaf bubbles, keyed by categoryId,
  // using the same `computeRealizedForCategoryPillar` helper the
  // popup's `filteredRealized` is built on. One function, one way.
  const leafROverrides = useMemo(() => {
    if (!tree) return {} as Record<string, number>;
    const overrides: Record<string, number> = {};
    for (const node of tree.nodes) {
      if (node.isContainer) continue;
      if (!node.pillar) continue;
      // Only override leaf bubbles — containers show the
      // aggregate (which the engine already sums correctly across
      // descendants and the popup shows unfiltered).
      if (node.childIds.length > 0) continue;
      overrides[node.categoryId] = computeRealizedForCategoryPillar(
        node.categoryId,
        node.pillar as any,
        (transactions as any[]) ?? [],
        recurringStatus,
      );
    }
    return overrides;
  }, [tree, transactions, recurringStatus]);

  const rootPeers = useMemo(() => {
    if (!tree) return { pinned: [], rest: [] };
    // Walk the tree at the "first non-container going up" position
    // so the leaf categories that live under pillar groups
    // ("Gastos", "Ingresos", "Ahorros", "Inversiones") are
    // surfaced at the root level.
    const investmentNodes = dataNodesInPillar(tree, 'investment');
    const savingsNodes = dataNodesInPillar(tree, 'savings');
    const expenseNodes = dataNodesInPillar(tree, 'expense');
    // The pinned Inversiones/Ahorros slots are synthetic
    // aggregates of all investment/savings leaves — they are not
    // real category nodes. The color matches the spec's pillar
    // palette; the P/R is the sum across the leaves.
    const pinned: BubbleNode[] = [];
    if (investmentNodes.length > 0) {
      const aggP = investmentNodes.reduce((s, n) => s + n.planned, 0);
      const aggR = investmentNodes.reduce((s, n) => s + n.realized, 0);
      pinned.push({
        id: '__pinned_investment__',
        name: t('finance.budget_investments'),
        P: aggP,
        R: aggR,
        sizeAmount: Math.max(aggP, Math.abs(aggR), 1),
        color: '#d9a441',
        hasChildren: false,
        isPinned: true,
        pinnedSlot: 'investment',
      });
    }
    if (savingsNodes.length > 0) {
      const aggP = savingsNodes.reduce((s, n) => s + n.planned, 0);
      const aggR = savingsNodes.reduce((s, n) => s + n.realized, 0);
      pinned.push({
        id: '__pinned_savings__',
        name: t('finance.budget_savings'),
        P: aggP,
        R: aggR,
        sizeAmount: Math.max(aggP, Math.abs(aggR), 1),
        color: '#9b8bc4',
        hasChildren: false,
        isPinned: true,
        pinnedSlot: 'savings',
      });
    }
    // Top-level expense categories are the rest of the peers. Per
    // the spec, income categories are NOT shown as peers at the
    // root — they live inside the Ingresos anchor and are
    // accessible via the aggregate popup.
    const rest = expenseNodes
      .map((n) => treeNodeToBubble(n))
      .filter((n): n is BubbleNode => n !== null)
      .map((n) => applyLeafROverride(n, leafROverrides))
      .sort((a, b) => (b.sizeAmount ?? b.P) - (a.sizeAmount ?? a.P));
    return { pinned, rest };
  }, [tree, leafROverrides]);

  const levelPeers = useMemo(() => {
    if (!tree) return { pinned: [], rest: [] };
    if (path.length === 0) {
      return rootPeers;
    }
    const active = path[path.length - 1];
    const children = active.childIds
      .map((id) => tree.byCategoryId[id])
      .filter((n): n is BudgetTreeNode => !!n);
    const rest = children
      .map((n) => treeNodeToBubble(n))
      .filter((n): n is BubbleNode => n !== null)
      .map((n) => applyLeafROverride(n, leafROverrides))
      .sort((a, b) => b.P - a.P);
    return { pinned: [], rest };
  }, [tree, path, rootPeers, leafROverrides]);

  const layout = useMemo<Layout | null>(() => {
    if (!tree) return null;
    const { pinned, rest } = levelPeers;
    // `pinned` is already `BubbleNode[]` with `pinnedSlot` set
    // (root: synthetic aggregates; deeper levels: empty). No
    // conversion needed.
    const result = layoutBubbleLevel({
      canvasW: 390,
      canvasH: 520,
      pinned,
      rest,
      ...(overflowExpanded ? { overflowExpandedItems: overflowExpanded } : {}),
    });
    return result;
  }, [tree, levelPeers, overflowExpanded]);

  // Pillar totals for the Ingresos anchor. Same data + same
  // function the popup uses — `computeRealizedForPillar('income',
  // ...)` filters to kind=income across all categories, which is
  // exactly what the Ingresos popup lists. No second way of
  // computing the same thing.
  const ingresosR = useMemo(
    () =>
      path.length === 0
        ? computeRealizedForPillar(
            "income",
            (transactions as any[]) ?? [],
            recurringStatus,
          )
        : 0,
    [path, recurringStatus, transactions],
  );

  // Active node for the center slot.
  const active: ActiveNode = useMemo(() => {
    if (path.length === 0) {
      if (!tree) {
        return { name: ROOT_CENTER_NAME, color: ROOT_CENTER_COLOR, P: 0, R: 0, childCount: 0 };
      }
      // The Ingresos anchor's R is the sum of every income
      // item in the month (posted txs + pending recurrings),
      // computed by the SAME `sumFilteredRealized` the popup
      // uses — so the outside bubble and the popup header
      // show the same number.
      const incomeNodes = dataNodesInPillar(tree, 'income');
      const P = incomeNodes.reduce((s, n) => s + n.planned, 0);
      return {
        name: ROOT_CENTER_NAME,
        color: ROOT_CENTER_COLOR,
        P,
        R: ingresosR,
        childCount:
          rootPeers.rest.length +
          rootPeers.pinned.length,
      };
    }
    const a = path[path.length - 1];
    // For a leaf center, override the engine's per-node R with
    // the pillar-scoped total (same as the leaf popup header).
    const aIsLeaf = a.childIds.length === 0;
    const aR = aIsLeaf
      ? (leafROverrides[a.categoryId] ?? a.realized)
      : a.realized;
    return {
      name: a.name,
      color: a.color ?? '#7c9070',
      P: a.planned,
      R: aR,
      childCount: tree?.byCategoryId[a.categoryId]?.childIds.length ?? 0,
    };
  }, [tree, path, rootPeers, leafROverrides]);

  // Build the bubbles to render at the current (settled) level.
  // The canvas calls this every render so each bubble has a stable
  // `key` for React's reconciliation.
  const currentBubbles: RenderedBubble[] = useMemo(() => {
    if (!layout || !tree) return [];
    const out: RenderedBubble[] = [];
    out.push({
      key: '__center__',
      node: {
        id: '__center__',
        name: active.name,
        P: active.P,
        R: active.R,
        color: active.color,
        hasChildren: true,
      },
      x: layout.center.x,
      y: layout.center.y,
      r: layout.center.r,
      slot: 'center',
      index: 0,
      role: 'static',
    });
    layout.peers.forEach((p, i) => {
      const slot: BubbleSlot = (() => {
        if (p.node.isOverflow) return 'overflow';
        if (p.node.isCollapse) return 'collapse';
        if (p.node.pinnedSlot === 'savings') return 'pinned-savings';
        if (p.node.pinnedSlot === 'investment') return 'pinned-investment';
        return 'peer';
      })();
      out.push({
        key: p.node.id,
        node: p.node,
        x: p.x,
        y: p.y,
        r: p.r,
        slot,
        index: i + 1,
        role: 'static',
      });
    });
    return out;
  }, [layout, tree, active]);

  // Update the current-level ref every render. We use this to know
  // which peers are "old" once a drill begins.
  useEffect(() => {
    if (!drillTarget) {
      currentLevelRef.current = {
        layout: layout!,
        active,
        bubbles: currentBubbles,
      };
    }
  }, [layout, active, currentBubbles, drillTarget]);

  // ── Drill-in / drill-out ───────────────────────────────────────────

  const handleBubblePress = useCallback(
    (id: string) => {
      if (!layout || !currentLevelRef.current) return;
      if (id === '__center__') {
        // Center tap opens the aggregate popup for the active node.
        if (path.length === 0) {
          // At the root, the center is the synthetic "Ingresos"
          // anchor — it has no real descendants. The aggregate
          // popup for the root should list every leaf of the
          // active pillar (income, expense, savings, or
          // investment) rather than just the anchor's
          // (empty) descendants. Otherwise, tapping the center
          // shows only the single largest income leaf and hides
          // the rest of the pillar.
          if (!tree) return;
          // Determine the active pillar from the active center
          // node (which is always "Ingresos" at the root). The
          // spec maps root centers to specific pillars
          // (Ingresos → income; we only have Ingresos as the
          // root center today, but the logic is general).
          const activePillar = 'income';
          const pillarNodes = dataNodesInPillar(
            tree,
            activePillar,
          );
          if (pillarNodes.length === 0) return;
          // Pick a representative category to anchor the popup
          // (used for the title's swatch color and as a
          // fallback categoryId if the popup ever needs one).
          const anchor = [...pillarNodes].sort(
            (a, b) => b.planned - a.planned,
          )[0];
          if (!anchor) return;
          // Use the engine's `incomeCategoryIds` set (every
          // category with at least one income item, including
          // categories whose most-recent item is an expense —
          // e.g. "alquiler" with a +50 income on 06-13 and a -5
          // expense on 06-20). This is wider than `pillarNodes`
          // (which only includes income-classified leaves) and is
          // what the user expects from the Ingresos aggregate.
          const incomeTargetIds = tree.incomeCategoryIds.length > 0
            ? tree.incomeCategoryIds
            : pillarNodes.map((n) => n.categoryId);
          // R is the SAME value shown on the OUTSIDE Ingresos
          // center bubble — computed by the same
          // `sumFilteredRealized` on the same data sources.
          // No second way of calculating the same thing.
          const totalRealized = ingresosR;
          const totalPlanned = pillarNodes.reduce(
            (s, n) => s + n.planned,
            0,
          );
          setPopup({
            categoryId: anchor.categoryId,
            categoryName: t('finance.budget_income'),
            color: ROOT_CENTER_COLOR,
            realized: totalRealized,
            planned: totalPlanned,
            aggregate: true,
            pillar: 'income',
            targetCategoryIds: incomeTargetIds,
          });
          return;
        }
        const a = path[path.length - 1];
        setPopup({
          categoryId: a.categoryId,
          categoryName: a.name,
          color: a.color ?? '#7c9070',
          realized: a.realized,
          planned: a.planned,
          aggregate: true,
          pillar: a.pillar,
        });
        return;
      }
      const placed = layout.peers.find((p) => p.node.id === id);
      if (!placed) return;
      if (placed.node.isCollapse) {
        setOverflowExpanded(null);
        return;
      }
      if (placed.node.isOverflow) {
        setOverflowExpanded(placed.node.overflowItems ?? null);
        return;
      }
      if (!placed.node.hasChildren) {
        // Leaf: open the popup for this single category. The
        // popup filters by the leaf's pillar so a category with
        // both income and expense items only shows the matching
        // side (e.g. "alquiler" with +50 income on 06-13 and
        // -5 expense on 06-20 shows only the expense items
        // when the bubble is classified as an expense).
        const leafNode = tree?.byCategoryId[placed.node.id];
        setPopup({
          categoryId: placed.node.id,
          categoryName: placed.node.name,
          color: placed.node.color,
          realized: placed.node.R,
          planned: placed.node.P,
          aggregate: false,
          pillar: leafNode?.pillar,
        });
        return;
      }
      if (tree) {
        // Capture the tapped bubble's peer-slot rect.
        const startRect = {
          x: placed.x,
          y: placed.y,
          r: placed.r,
        };
        // Compute the new level's bubbles (the children of the
        // tapped node).
        const newChild = tree.byCategoryId[id];
        if (!newChild) return;
        // Build the next level's peer set & layout synchronously
        // so we have it for the transition.
        const nextLevelPeers = (() => {
          if (newChild) {
            const children = newChild.childIds
              .map((cid) => tree.byCategoryId[cid])
              .filter((n): n is BudgetTreeNode => !!n);
            return children
              .map((n) => treeNodeToBubble(n))
              .filter((n): n is BubbleNode => n !== null)
              .sort((a, b) => b.P - a.P);
          }
          return [];
        })();
        const nextLayout = layoutBubbleLevel({
          canvasW: 390,
          canvasH: 520,
          pinned: [],
          rest: nextLevelPeers,
        });
        const nextActive: ActiveNode = {
          name: newChild.name,
          color: newChild.color ?? '#7c9070',
          P: newChild.planned,
          R: newChild.realized,
          childCount: newChild.childIds.length,
        };
        const nextBubbles: RenderedBubble[] = [
          {
            key: '__center__',
            node: {
              id: '__center__',
              name: nextActive.name,
              P: nextActive.P,
              R: nextActive.R,
              color: nextActive.color,
              hasChildren: true,
            },
            x: nextLayout.center.x,
            y: nextLayout.center.y,
            r: nextLayout.center.r,
            slot: 'center',
            index: 0,
            role: 'new-center',
          },
          ...nextLayout.peers.map((p, i) => ({
            key: p.node.id,
            node: p.node,
            x: p.x,
            y: p.y,
            r: p.r,
            slot: ((): BubbleSlot => {
              if (p.node.isOverflow) return 'overflow';
              if (p.node.isCollapse) return 'collapse';
              if (p.node.pinnedSlot === 'savings') return 'pinned-savings';
              if (p.node.pinnedSlot === 'investment')
                return 'pinned-investment';
              return 'peer';
            })(),
            index: i + 1,
            role: 'fading-in' as const,
          })),
        ];
        // Mark the previous level's bubbles with their transition
        // role. The tapped one is 'tapped', the rest are
        // 'fading-out', and the old center is 'old-center'.
        const prevBubbles = currentLevelRef.current.bubbles.map((b) => {
          if (b.key === '__center__') {
            return { ...b, role: 'old-center' as const };
          }
          if (b.key === id) {
            return {
              ...b,
              role: 'tapped' as const,
              // Use the captured startRect (in case layout changed
              // between tap and the start of the transition).
              x: startRect.x,
              y: startRect.y,
              r: startRect.r,
            };
          }
          return { ...b, role: 'fading-out' as const };
        });

        // Begin the transition.
        setDrillTarget({
          tappedId: id,
          startRect,
          endRect: {
            x: nextLayout.center.x,
            y: nextLayout.center.y,
            r: nextLayout.center.r,
          },
          prevLevel: prevBubbles,
          nextLevel: nextBubbles,
          prevActive: currentLevelRef.current.active,
        });
        transition.value = 0;
        transition.value = withTiming(
          1,
          { duration: TRANSITION_MS, easing: Easing.bezier(0.25, 1, 0.4, 1) },
          (finished) => {
            if (finished) {
              runOnJS(commitDrill)();
            }
          },
        );
        // commitDrill runs on the JS thread; it pushes the new
        // node onto the path and clears drillTarget.
        function commitDrill() {
          setPath((p) => [...p, newChild]);
          setDrillTarget(null);
        }
      }
      // Leaf case: M5 wires the popup.
    },
    [layout, tree, transition, path],
  );

  const handleBack = useCallback(() => {
    setOverflowExpanded(null);
    setPath((p) => p.slice(0, -1));
  }, []);

  if (isLoading || !tree || !layout) {
    return (
      <View style={styles.loading}>
        <Body color="subtext">{t('common.loading')}</Body>
      </View>
    );
  }

  const pLabel = t('finance.budget_p');
  const rLabel = t('finance.budget_r');
  const renderable = drillTarget
    ? renderMergedLevels(drillTarget)
    : currentBubbles;

  const breadcrumb = drillTarget
    ? drillTarget.prevActive
    : active;

  return (
    <View style={styles.container}>
      <BubbleBreadcrumb
        activeName={breadcrumb.name}
        realized={breadcrumb.R}
        planned={breadcrumb.P}
        childCount={breadcrumb.childCount}
        canGoBack={path.length > 0}
        onBack={handleBack}
      />
      <View style={styles.canvas}>
        {renderable.map((b) => (
          <Bubble
            key={b.key + ':' + b.role}
            id={b.key}
            node={b.node}
            x={b.x}
            y={b.y}
            r={b.r}
            slot={b.slot}
            index={b.index}
            onPress={handleBubblePress}
            pLabel={pLabel}
            rLabel={rLabel}
            transition={transition}
            transitionRole={b.role}
            startRect={
              b.role === 'tapped' && drillTarget
                ? drillTarget.startRect
                : undefined
            }
            endRect={
              b.role === 'tapped' && drillTarget
                ? drillTarget.endRect
                : undefined
            }
          />
        ))}
      </View>
      {popup ? (
        <TransactionsSheet
          visible
          onClose={() => setPopup(null)}
          categoryId={popup.categoryId as any}
          categoryName={popup.categoryName}
          color={popup.color}
          monthKey={monthKey}
          realized={popup.realized}
          planned={popup.planned}
          aggregate={popup.aggregate}
          {...(popup.targetCategoryIds
            ? { targetCategoryIds: popup.targetCategoryIds }
            : {})}
          {...(popup.pillar ? { pillar: popup.pillar } : {})}
          {...(!popup.aggregate && onEditBudget
            ? { onEditBudget: () => onEditBudget(popup.categoryId) }
            : {})}
        />
      ) : null}
    </View>
  );
}

function renderMergedLevels(target: {
  prevLevel: RenderedBubble[];
  nextLevel: RenderedBubble[];
}): RenderedBubble[] {
  // Combine prev + next into a single render list. The Bubble
  // component decides its own opacity/transform from the shared
  // `transition` value and its `role` prop. Both layers are
  // rendered so React can mount/unmount them as the roles change.
  return [...target.prevLevel, ...target.nextLevel];
}

// Returns the "data-level" categories in a given pillar — i.e. the
// leaf categories with rules and/or realized transactions, skipping
// pillar-group containers (e.g. "Gastos", "Ingresos") that exist
// only as organizational parents. A category counts as data-level
// if it has a parent that is itself a container, or if it has no
// parent at all.
function dataNodesInPillar(
  tree: { nodes: BudgetTreeNode[]; byCategoryId: Record<string, BudgetTreeNode> },
  pillar: 'income' | 'expense' | 'savings' | 'investment',
): BudgetTreeNode[] {
  return tree.nodes.filter((n) => {
    if (n.pillar !== pillar) return false;
    if (n.isContainer) return false;
    if (!n.parentId) return true;
    const parent = tree.byCategoryId[n.parentId];
    return parent?.isContainer === true;
  });
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  loading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  canvas: {
    height: 520,
    position: 'relative',
  },
});
