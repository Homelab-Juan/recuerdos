import { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { t } from '@/i18n';
import { useCachedQuery } from '@/hooks/useCachedQuery';
import { api } from '@/lib/convex/queries';
import { Body } from '@/ui/components';
import { useTheme } from '@/ui/theme';

import { useFinanceScope, useTransactions } from '../../hooks';
import { useBudgetTree, type BudgetTreeNode } from '../../hooks/useBudgetTree';
import { formatFinanceAmount } from '../../utils';
import {
  computeRealizedForCategoryPillar,
  computeRealizedForPillar,
} from '../bubble/filteredRealized';
import { TransactionsSheet } from '../bubble/TransactionsSheet';
import { PillarCardsView } from './PillarCardsView';
import { PillarCategoryList } from './PillarCategoryList';
import { PillarRowItem, PILLAR_COLORS } from './PillarRowItem';

export type PillarListViewProps = {
  monthKey: string;
  /** Called when the user taps the pencil icon in the popup. */
  onEditBudget?: (categoryId: string) => void;
};

type ListMode =
  | { kind: 'pillars' }
  | { kind: 'category-list'; pillar: 'income' | 'expense' | 'savings' | 'investment' }
  | {
      kind: 'parent-list';
      pillar: 'income' | 'expense' | 'savings' | 'investment';
      parentId: string;
      parentName: string;
      childCategoryIds: string[];
    };

function pillarLabel(pillar: 'income' | 'expense' | 'savings' | 'investment'): string {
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

export function PillarListView({ monthKey, onEditBudget }: PillarListViewProps) {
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
  const [popup, setPopup] = useState<{
    categoryId: string;
    categoryName: string;
    color: string;
    realized: number;
    planned: number;
    aggregate: boolean;
    pillar?: 'income' | 'expense' | 'savings' | 'investment';
  } | null>(null);

  const opacity = useSharedValue(1);

  useEffect(() => {
    opacity.value = 0;
    opacity.value = withTiming(1, { duration: 150 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    mode.kind,
    mode.kind === 'category-list' ? mode.pillar : null,
    mode.kind === 'parent-list' ? mode.parentId : null,
  ]);

  const animatedStyle = useAnimatedStyle(() => ({ opacity: opacity.value }));

  const handlePillarPress = useCallback(
    (pillar: 'income' | 'expense' | 'savings' | 'investment') => {
      setMode({ kind: 'category-list', pillar });
    },
    [],
  );

  const handleBack = useCallback(() => {
    if (mode.kind === 'parent-list') {
      setMode({ kind: 'category-list', pillar: mode.pillar });
    } else {
      setMode({ kind: 'pillars' });
    }
  }, [mode]);

  // When a row is tapped: if the category has children, drill
  // into them (set parent-list mode). If it's a leaf, open the
  // transactions popup. Same navigation model as the bubble
  // view's drill-in.
  const handleRowPress = useCallback(
    (node: BudgetTreeNode, listPillar: 'income' | 'expense' | 'savings' | 'investment') => {
      if (node.childIds.length > 0) {
        // Drill into this parent's children.
        setMode({
          kind: 'parent-list',
          pillar: listPillar,
          parentId: node.categoryId,
          parentName: node.name,
          childCategoryIds: node.childIds,
        });
        return;
      }
      // Leaf: open the popup.
      const overrides = leafRByPillar[listPillar] ?? {};
      setPopup({
        categoryId: node.categoryId,
        categoryName: node.name,
        color: node.color ?? '#7c9070',
        realized: overrides[node.categoryId] ?? node.realized,
        planned: node.planned,
        aggregate: false,
        pillar: listPillar,
      });
    },
    [leafRByPillar],
  );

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
      {...(!popup.aggregate && onEditBudget
        ? { onEditBudget: () => onEditBudget(popup.categoryId) }
        : {})}
    />
  ) : null;

  if (mode.kind === 'category-list' || mode.kind === 'parent-list') {
    return (
      <>
        <Animated.View style={animatedStyle}>
          <PillarCategoryList
            tree={tree}
            pillar={mode.pillar}
            pillarR={pillarTotals[mode.pillar]}
            leafROverrides={leafRByPillar[mode.pillar] ?? {}}
            onBack={handleBack}
            onRowPress={handleRowPress}
            parentFilter={
              mode.kind === 'parent-list'
                ? { parentId: mode.parentId, childCategoryIds: mode.childCategoryIds }
                : undefined
            }
            parentFilterName={mode.kind === 'parent-list' ? mode.parentName : undefined}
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
  pillar: 'income' | 'expense' | 'savings' | 'investment';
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
