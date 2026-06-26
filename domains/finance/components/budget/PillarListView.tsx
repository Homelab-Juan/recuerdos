import { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { t } from '@/i18n';
import { useCachedQuery } from '@/shared/hooks/useCachedQuery';
import { api } from '@/lib/convex/queries';
import { Body } from '@/shared/ui/components';
import { useTheme } from '@/shared/ui/theme';

import { useFinanceScope, useTransactions } from '../../hooks';
import { useBudgetTree, type BudgetTreeNode } from '../../hooks/useBudgetTree';
import { formatFinanceAmount } from '../../utils';
import {
  computeRealizedForCategoryPillar,
  computeRealizedForPillar,
} from '../bubble/filteredRealized';
import { TransactionsSheet } from '../bubble/TransactionsSheet';
import { getRowAction, type PillarKind, type RowPopupState } from './pillarListLogic';
import { PillarCardsView } from './PillarCardsView';
import { PillarCategoryList } from './PillarCategoryList';
import { PillarRowItem, PILLAR_COLORS } from './PillarRowItem';

export type PillarListViewProps = {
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

type ListMode =
  | { kind: 'pillars' }
  | {
      kind: 'category-list';
      pillar: PillarKind;
      /**
       * The drill-in path. Empty at the pillar root; otherwise
       * each entry is a categoryId representing one level of
       * drill-in. E.g. `[coche]` = drilled into coche, showing
       * coche as the base row + its direct children. Mirrors
       * the bubble view's `path` state.
       */
      path: string[];
    };

function pillarLabel(pillar: PillarKind): string {
  switch (pillar) {
    case 'income':
      return t('finance.income');
    case 'expense':
      return t('finance.expense');
    case 'savings':
      return t('finance.budget_savings');
    case 'investment':
      return t('finance.budget_investments');
  }
}

export function PillarListView({ monthKey, onEditBudget, onDeleteForThisMonth, allRules }: PillarListViewProps) {
  // SAME data sources as BubbleCanvas. One engine, one way.
  const { tree } = useBudgetTree(monthKey);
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

  // SAME pillar totals as BubbleCanvas — `computeRealizedForPillar`
  // for each pillar. Used by the cards AND the category list
  // headers so the flat view's numbers match the bubble view's.
  const pillarTotals = useMemo(() => {
    const txs = (transactions as any[]) ?? [];
    return {
      income: computeRealizedForPillar('income', txs, recurringStatus),
      expense: computeRealizedForPillar('expense', txs, recurringStatus),
      savings: computeRealizedForPillar('savings', txs, recurringStatus),
      investment: computeRealizedForPillar('investment', txs, recurringStatus),
    };
  }, [transactions, recurringStatus]);

  // SAME per-pillar R overrides as the bubble view uses for
  // its leaf bubbles — but computed for EVERY pillar a category
  // has items in, not just the node's classified pillar. This
  // is what makes alquiler (classified as expense, but has a
  // +50 income tx) show up in the Ingresos list with its income
  // R (+50), not its expense R (-10). Uses the SAME
  // `computeRealizedForCategoryPillar` function.
  const leafRByPillar = useMemo(() => {
    if (!tree) return { income: {}, expense: {}, savings: {}, investment: {} } as Record<string, Record<string, number>>;
    const txs = (transactions as any[]) ?? [];
    const result: Record<string, Record<string, number>> = {
      income: {},
      expense: {},
      savings: {},
      investment: {},
    };
    for (const catId of tree.incomeCategoryIds) {
      result.income[catId] = computeRealizedForCategoryPillar(catId, 'income', txs, recurringStatus);
    }
    for (const catId of tree.expenseCategoryIds) {
      result.expense[catId] = computeRealizedForCategoryPillar(catId, 'expense', txs, recurringStatus);
    }
    for (const node of tree.nodes) {
      if (node.isContainer || node.childIds.length > 0) continue;
      if (node.pillar === 'savings') {
        result.savings[node.categoryId] = computeRealizedForCategoryPillar(node.categoryId, 'savings', txs, recurringStatus);
      } else if (node.pillar === 'investment') {
        result.investment[node.categoryId] = computeRealizedForCategoryPillar(node.categoryId, 'investment', txs, recurringStatus);
      }
    }
    return result;
  }, [tree, transactions, recurringStatus]);

  const [mode, setMode] = useState<ListMode>({ kind: 'pillars' });
  const [popup, setPopup] = useState<RowPopupState | null>(null);

  const opacity = useSharedValue(1);

  useEffect(() => {
    opacity.value = 0;
    opacity.value = withTiming(1, { duration: 150 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    mode.kind,
    mode.kind === 'category-list' ? mode.pillar : null,
    mode.kind === 'category-list' ? mode.path.join('/') : null,
  ]);

  const animatedStyle = useAnimatedStyle(() => ({ opacity: opacity.value }));

  const handlePillarPress = useCallback((pillar: PillarKind) => {
    setMode({ kind: 'category-list', pillar, path: [] });
  }, []);

  // Back: pop one level of the drill-in path, or return to the
  // pillar cards if we're at the root.
  const handleBack = useCallback(() => {
    setMode((m) => {
      if (m.kind === 'category-list' && m.path.length > 0) {
        return { ...m, path: m.path.slice(0, -1) };
      }
      return { kind: 'pillars' };
    });
  }, []);

  // Row tap: the row's `role` (base vs child) determines the
  // action. The base row opens the aggregated popup (matches the
  // bubble view's center tap). A child row with children drills
  // in (pushes to the path). A child row without children opens
  // the single-category popup. The actual mapping is in
  // `getRowAction` in `pillarListLogic.ts` — a single call
  // site so the rule lives in one place and is unit-tested.
  const handleRowPress = useCallback(
    (
      node: BudgetTreeNode,
      listPillar: PillarKind,
      role: 'base' | 'child',
    ) => {
      const overrides = leafRByPillar[listPillar] ?? {};
      const action = getRowAction(node, role, listPillar, overrides);
      if (action.kind === 'drill-in') {
        setMode((m) =>
          m.kind === 'category-list'
            ? { ...m, path: [...m.path, node.categoryId] }
            : m,
        );
        return;
      }
      setPopup(action.state);
    },
    [leafRByPillar],
  );

  const canEditBudget = useMemo(() => {
    if (!popup || popup.aggregate || !allRules) return false;
    return allRules.some((r) => r.categoryId === popup.categoryId);
  }, [popup, allRules]);

  if (!tree) {
    return (
      <View style={styles.loading}>
        <Body color="subtext">{t('common.loading')}</Body>
      </View>
    );
  }

  const popupElement = popup ? (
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
      {...(popup.pillar ? { pillar: popup.pillar } : {})}
      {...(!popup.aggregate && canEditBudget && onEditBudget
        ? { onEditBudget: () => onEditBudget(popup.categoryId) }
        : {})}
      {...(!popup.aggregate && canEditBudget && onDeleteForThisMonth
        ? { onDeleteForThisMonth: () => onDeleteForThisMonth(popup.categoryId) }
        : {})}
    />
  ) : null;

  if (mode.kind === 'category-list') {
    return (
      <>
        <Animated.View style={animatedStyle}>
          <PillarCategoryList
            tree={tree}
            pillar={mode.pillar}
            path={mode.path}
            pillarR={pillarTotals[mode.pillar]}
            leafROverrides={leafRByPillar[mode.pillar] ?? {}}
            onBack={handleBack}
            onRowPress={handleRowPress}
          />
        </Animated.View>
        {popupElement}
      </>
    );
  }

  return (
    <>
      <Animated.View style={animatedStyle}>
        <PillarCardsView
          tree={tree}
          pillarTotals={pillarTotals}
          onPillarPress={handlePillarPress}
        />
      </Animated.View>
      {popupElement}
    </>
  );
}

export type PillarRowSectionProps = {
  pillar: PillarKind;
  rows: BudgetTreeNode[];
  totals: { planned: number; realized: number };
  onRowPress?: (node: BudgetTreeNode) => void;
};

function PillarSection({
  pillar,
  rows,
  totals,
  onRowPress,
}: PillarRowSectionProps) {
  const { colors } = useTheme();
  const accentColor = PILLAR_COLORS[pillar];

  if (rows.length === 0) return null;

  return (
    <View style={styles.section}>
      <View style={[styles.sectionHeader, { borderBottomColor: colors.border }]}>
        <View style={[styles.pillarDot, { backgroundColor: accentColor }]} />
        <Body style={[styles.pillarLabel, { color: colors.text }]}>
          {pillarLabel(pillar).toUpperCase()}
        </Body>
        <View style={styles.spacer} />
        <Body style={[styles.totalsLabel, { color: colors.subtext }]}>
          {formatFinanceAmount(totals.realized)} / {formatFinanceAmount(totals.planned)}
        </Body>
      </View>
      {rows.map((node) => (
        <PillarRowItem
          key={node.categoryId}
          node={node}
          accentColor={accentColor}
          onPress={onRowPress}
        />
      ))}
    </View>
  );
}

export { PillarSection };

const styles = StyleSheet.create({
  loading: { paddingVertical: 40, alignItems: 'center' },
  section: { marginBottom: 16 },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 4,
    paddingVertical: 8,
    borderBottomWidth: 1,
    marginBottom: 8,
    gap: 8,
  },
  pillarDot: { width: 8, height: 8, borderRadius: 4 },
  pillarLabel: { fontWeight: '700', letterSpacing: 1, fontSize: 13 },
  spacer: { flex: 1 },
  totalsLabel: { fontWeight: '600', fontSize: 12 },
});
