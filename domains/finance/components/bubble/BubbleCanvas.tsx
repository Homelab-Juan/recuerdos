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
// The "Ingresos" anchored center is synthesized via
// `getIncomeAnchorNode` in `bubbleData.ts` (the engine doesn't
// emit a node for it because it's a pillar-level aggregate, not
// a category). The Ingresos anchor is now also a drillable
// peer of the root: tapping the Ingresos center at the root
// pushes the synthetic anchor to the `path` and the view
// re-renders with the income categories as peers. The center
// stays put during this drill (the `'center-unchanged'` role
// in the transition) — only the peers change.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import {
  Easing,
  runOnJS,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { t } from '@/i18n';
import { Body } from '@/shared/ui/components';

import { useFinanceScope, useRecurringStatus, useTransactions } from '../../hooks';
import { useBudgetTree, type BudgetTreeNode } from '../../hooks/useBudgetTree';
import { Bubble, type BubbleSlot } from './Bubble';
import { BubbleBreadcrumb } from './BubbleBreadcrumb';
import {
  applyBubbleLeafROverride,
  computeLeafROverridesByPillar,
  getDrillInChildNodes,
  getIncomeAnchorNode,
  getIncomeLevelPeers,
  getLeafPopupState,
  getListPillar,
  getRootLevelPeers,
  INGRESOS_ANCHOR_CATEGORY_ID,
  type PillarKind,
} from './bubbleData';
import { computeRealizedForPillar } from './filteredRealized';
import { layoutBubbleLevel, treeNodeToBubble, type BubbleNode, type Layout } from './layout';
import { TransactionsSheet } from './TransactionsSheet';

const ROOT_CENTER_NAME = 'Ingresos';
const ROOT_CENTER_COLOR = '#7c9070';
const TRANSITION_MS = 460;

export type BubbleCanvasProps = {
  monthKey: string;
  /** Called when the user taps the pencil icon in the popup. */
  onEditBudget?: (categoryId: string) => void;
  /**
   * Called when the user taps the trash icon in the popup
   * (the "delete for this month" action). The parent is
   * responsible for the confirmation flow and calling the
   * `archiveBudgetRuleFromMonth` mutation.
   */
  onDeleteForThisMonth?: (categoryId: string) => void;
  /** All budget rules, used to determine if a rule exists for the popup category. */
  allRules?: { categoryId: string; ruleId: string }[];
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
    | 'fading-in' // a new child
    | 'center-unchanged'; // the center stays put (Ingresos drill)
};

export function BubbleCanvas({ monthKey, onEditBudget, onDeleteForThisMonth, allRules }: BubbleCanvasProps) {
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
  // Local-first recurring status (replaces Convex listRecurring query).
  // Same shape: { recurring: [...] } with optional actualAmount per row.
  const recurringStatus = useRecurringStatus(monthKey);
  const [path, setPath] = useState<BudgetTreeNode[]>([]);
  const [overflowExpanded, setOverflowExpanded] = useState<
    BubbleNode[] | null
  >(null);
  // M5: the popup is controlled here. `kind` is 'leaf' for a single
  // category or 'aggregate' for the active node's full subtree.
  // `targetCategoryIds` is an explicit override for the category
  // set the popup should list — used at the root center (the
  // Ingresos anchor is synthetic and has no real descendants) and
  // at the income level (the synthetic anchor's `childIds` are the
  // income category IDs, but the popup walks the categories list
  // by `parentIds` to find descendants, so without an override it
  // would be empty for a synthetic id).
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
        pillar?: PillarKind;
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

  // Per-pillar leaf R override. The engine's per-node R is the
  // SIGNED sum across ALL pillars — wrong for a mixed-pillar leaf
  // like `alquiler` (has +50 income and -5 expense → engine R = 40,
  // but the leaf popup filters to the leaf's pillar and shows
  // only the matching side, e.g. -10 for expenses). The per-pillar
  // map gives the correct R for each list — `expense` for the
  // root peer set, `income` for the income level peer set, and the
  // active node's pillar for a drill-in level. This map is the
  // bubble-side counterpart of `PillarListView`'s `leafRByPillar`
  // and the same one-source-of-truth pattern as `applyPillarListR`
  // in the pillar view.
  const leafROverridesByPillar = useMemo(
    () =>
      tree          ? computeLeafROverridesByPillar(
            tree,
            (transactions as any[]) ?? [],
            recurringStatus.recurring ? { recurring: recurringStatus.recurring } : undefined,
          )
        : ({ income: {}, expense: {}, savings: {}, investment: {} } as Record<
            PillarKind,
            Record<string, number>
          >),
    [tree, transactions, recurringStatus],
  );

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
            recurringStatus.recurring ? { recurring: recurringStatus.recurring } : undefined,
          )
        : 0,
    [path, recurringStatus, transactions],
  );

  // Synthetic Ingresos anchor. A `BudgetTreeNode`-shaped value
  // pushed to the `path` when the user drills into the income
  // level. Its `categoryId` is a sentinel; its `childIds` are the
  // income category ids from the engine, so the canvas's existing
  // drill-in logic can walk them the same way it walks a real
  // node's children.
  const ingresosAnchorNode = useMemo<BudgetTreeNode | null>(() => {
    if (!tree) return null;
    const incomePlanned = tree.incomeCategoryIds.reduce((sum, catId) => {
      const node = tree.byCategoryId[catId];
      return sum + (node?.planned ?? 0);
    }, 0);
    return getIncomeAnchorNode(
      tree,
      incomePlanned,
      ingresosR,
      ROOT_CENTER_NAME,
    );
  }, [tree, ingresosR]);

  const rootPeers = useMemo(() => {
    if (!tree) return { pinned: [], rest: [] };
    return getRootLevelPeers(tree, leafROverridesByPillar);
  }, [tree, leafROverridesByPillar]);

  const levelPeers = useMemo(() => {
    if (!tree) return { pinned: [], rest: [] };
    if (path.length === 0) {
      return rootPeers;
    }
    const active = path[path.length - 1];
    // Income level (synthetic Ingresos anchor). Pinned slots are
    // empty for the income level (no Inversiones / Ahorros for
    // income) — the pinned slots only apply at the root.
    if (active.categoryId === INGRESOS_ANCHOR_CATEGORY_ID) {
      return { pinned: [], rest: getIncomeLevelPeers(tree, leafROverridesByPillar) };
    }
    // Real-node drill-in. The peer's R uses the override for the
    // active node's pillar so a mixed-pillar child of a real
    // income node shows its income R in the income level (and the
    // expense R in the expense level). Children are filtered to
    // the active node's pillar (via `getDrillInChildNodes`) so a
    // mixed-pillar parent like "Calderon" (expense Hipoteca +
    // income Alquiler Cuenca) shows ONLY its expense child in
    // the expense drill; the income child stays reachable via
    // the Ingresos anchor — pillar-isolation outside
    // Ahorros/Inversiones.
    const listPillar = getListPillar(path);
    const children = getDrillInChildNodes(tree, active, listPillar);
    const rest = children
      .map((n) => treeNodeToBubble(n))
      .filter((n): n is BubbleNode => n !== null)
      .map((n) => applyBubbleLeafROverride(n, listPillar, leafROverridesByPillar))
      .sort((a, b) => b.P - a.P);
    return { pinned: [], rest };
  }, [tree, path, rootPeers, leafROverridesByPillar]);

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
      // show the same number. P is the sum of the income
      // categories' planned values.
      const incomePlanned = tree.incomeCategoryIds.reduce((sum, catId) => {
        const node = tree.byCategoryId[catId];
        return sum + (node?.planned ?? 0);
      }, 0);
      return {
        name: ROOT_CENTER_NAME,
        color: ROOT_CENTER_COLOR,
        P: incomePlanned,
        R: ingresosR,
        childCount:
          rootPeers.rest.length +
          rootPeers.pinned.length,
      };
    }
    const a = path[path.length - 1];
    // Income level (synthetic anchor): the anchor's properties
    // are already correct — it has the aggregate P/R over all
    // income categories and `childIds.length` income categories.
    if (a.categoryId === INGRESOS_ANCHOR_CATEGORY_ID) {
      return {
        name: a.name,
        color: a.color ?? ROOT_CENTER_COLOR,
        P: a.planned,
        R: a.realized,
        childCount: a.childIds.length,
      };
    }
    // Real-node drill-in. For a leaf center, override the
    // engine's per-node R with the pillar-scoped total (same as
    // the leaf popup header).
    const aIsLeaf = a.childIds.length === 0;
    const aPillar = a.pillar ?? 'expense';
    const aR = aIsLeaf
      ? (leafROverridesByPillar[aPillar]?.[a.categoryId] ?? a.realized)
      : a.realized;
    return {
      name: a.name,
      color: a.color ?? '#7c9070',
      P: a.planned,
      R: aR,
      // Use the pillar-filtered child count so the breadcrumb's
      // "N peers" matches the visible peer set for a mixed-pillar
      // parent (Calderon shows 1, not 2).
      childCount: tree
        ? getDrillInChildNodes(tree, tree.byCategoryId[a.categoryId] ?? a, getListPillar(path)).length
        : 0,
    };
  }, [tree, path, rootPeers, leafROverridesByPillar, ingresosR]);

  const canEditBudget = useMemo(() => {
    if (!popup || popup.aggregate || !allRules) return false;
    return allRules.some((r) => r.categoryId === popup.categoryId);
  }, [popup, allRules]);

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
        // ── Center tap ──────────────────────────────────────────────
        //
        // - At the root: drill into the income level. The Ingresos
        //   center stays put; the expense peers + pinned slots
        //   fade out; the income peers fade in.
        // - At the income level or any drill-in level: open the
        //   aggregated popup for the active node.
        if (path.length === 0) {
          if (!tree || !ingresosAnchorNode) return;
          // Build the income level layout.
          const incomeRest = getIncomeLevelPeers(tree, leafROverridesByPillar);
          const nextLayout = layoutBubbleLevel({
            canvasW: 390,
            canvasH: 520,
            pinned: [],
            rest: incomeRest,
          });
          // The Ingresos center stays at the same position; only
          // the peers change. The transition uses
          // 'center-unchanged' on both sides so the center
          // doesn't fade or scale.
          const centerRect = {
            x: layout.center.x,
            y: layout.center.y,
            r: layout.center.r,
          };
          const nextBubbles: RenderedBubble[] = [
            {
              key: '__center__',
              node: {
                id: '__center__',
                name: ingresosAnchorNode.name,
                P: ingresosAnchorNode.planned,
                R: ingresosAnchorNode.realized,
                color: ingresosAnchorNode.color ?? ROOT_CENTER_COLOR,
                hasChildren: true,
              },
              x: nextLayout.center.x,
              y: nextLayout.center.y,
              r: nextLayout.center.r,
              slot: 'center',
              index: 0,
              role: 'center-unchanged',
            },
            ...nextLayout.peers.map((p, i) => ({
              key: p.node.id,
              node: p.node,
              x: p.x,
              y: p.y,
              r: p.r,
              slot: 'peer' as BubbleSlot,
              index: i + 1,
              role: 'fading-in' as const,
            })),
          ];
          // Mark the previous level's bubbles: the center stays
          // put, everything else (expense peers + pinned) fades out.
          const prevBubbles = currentLevelRef.current.bubbles.map((b) => {
            if (b.key === '__center__') {
              return { ...b, role: 'center-unchanged' as const };
            }
            return { ...b, role: 'fading-out' as const };
          });
          setDrillTarget({
            tappedId: '__center__',
            startRect: centerRect,
            endRect: centerRect, // same — center doesn't move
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
                runOnJS(commitIngresosDrill)();
              }
            },
          );
          function commitIngresosDrill() {
            if (!ingresosAnchorNode) return;
            setPath([ingresosAnchorNode]);
            setDrillTarget(null);
          }
          return;
        }
        // Deeper level: open the aggregated popup. For the
        // synthetic Ingresos anchor, the popup needs an explicit
        // `targetCategoryIds` because the synthetic id has no
        // real descendants in the categories list.
        const a = path[path.length - 1];
        const isIngresosAnchor = a.categoryId === INGRESOS_ANCHOR_CATEGORY_ID;
        setPopup({
          categoryId: a.categoryId,
          categoryName: a.name,
          color: a.color ?? '#7c9070',
          realized: a.realized,
          planned: a.planned,
          aggregate: true,
          pillar: a.pillar,
          ...(isIngresosAnchor && tree
            ? { targetCategoryIds: tree.incomeCategoryIds }
            : {}),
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
        // popup filters by the LIST's pillar (the level's
        // context) — not the peer's classified pillar. At the
        // root, the listPillar is 'expense' (the Gastos
        // context), so a mixed-pillar peer like 'alquiler'
        // (classified as 'income' by its rule, but with
        // expense tx) shows its expense side. Mirrors the
        // pillar view's `getRowAction`, which uses `listPillar`
        // for the popup pillar. The fix for the mixed-pillar
        // popup bug.
        const listPillar = getListPillar(path);
        setPopup(getLeafPopupState(placed.node, listPillar));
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
        // so we have it for the transition. Children are filtered to
        // the tapped node's pillar (via `getDrillInChildNodes`) so a
        // mixed-pillar parent like "Calderon" shows only its expense
        // children in the expense drill; the income children stay
        // reachable via the Ingresos anchor.
        const nextLevelPeers = (() => {
          if (newChild) {
            const newListPillar = getListPillar([...path, newChild]);
            const children = getDrillInChildNodes(tree, newChild, newListPillar);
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
          childCount: nextLevelPeers.length,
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
    [layout, tree, transition, path, ingresosAnchorNode, leafROverridesByPillar],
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
    <>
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
          {...(!popup.aggregate && canEditBudget && onEditBudget
            ? { onEditBudget: () => onEditBudget(popup.categoryId) }
            : {})}
          {...(!popup.aggregate && canEditBudget && onDeleteForThisMonth
            ? { onDeleteForThisMonth: () => onDeleteForThisMonth(popup.categoryId) }
            : {})}
        />
      ) : null}
    </>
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
  //
  // Dedupe by the full React key (bubble id + role). For the
  // Ingresos drill, the center has the same id ('__center__')
  // AND the same role ('center-unchanged') in both layers —
  // it stays put while the peers transition. Rendering it
  // twice would trigger React's duplicate-key warning. The
  // other peers have unique ids per layer, so this dedup
  // doesn't affect them.
  const seen = new Set<string>();
  const out: RenderedBubble[] = [];
  for (const b of [...target.prevLevel, ...target.nextLevel]) {
    const key = `${b.key}:${b.role}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(b);
  }
  return out;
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
  // The bubble layout is computed for a 390px-wide canvas.
  // On narrow phones, `maxWidth: '100%'` caps the canvas to fit
  // (React Native resolves width to min(width, maxWidth)).
  // On wider screens, `alignSelf: 'center'` centers the fixed-width
  // box. Using `width: 390` instead of `width: 100%` is critical —
  // Yoga ignores alignSelf when width fills the parent.
  canvas: {
    width: 390,
    maxWidth: '100%',
    height: 520,
    alignSelf: 'center',
    position: 'relative',
  },
});
