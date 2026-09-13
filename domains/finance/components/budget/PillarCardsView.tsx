import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';

import { t } from '@/i18n';
import { DataCard } from '@/shared/ui/components/DataCard';

import type { BudgetTree } from '../../hooks/useBudgetTree';
import { formatFinanceAmount } from '../../utils';
import { countVisibleRows } from './pillarListLogic';
import { PILLAR_COLORS, PILLAR_ORDER, type Pillar } from './pillarColors';

export type PillarCardsViewProps = {
  tree: BudgetTree;
  /**
   * Pillar-scoped R totals, computed by the parent via
   * `computeRealizedForPillar` — the SAME function the bubble
   * view uses. One function, one way.
   */
  pillarTotals: {
    income: number;
    expense: number;
    savings: number;
    investment: number;
  };
  onPillarPress: (pillar: Pillar) => void;
};

function pillarLabel(pillar: Pillar): string {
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

function PillarCard({
  pillar,
  rowCount,
  realized,
  planned,
  onPress,
}: {
  pillar: Pillar;
  rowCount: number;
  realized: number;
  planned: number;
  onPress: () => void;
}) {
  const accent = PILLAR_COLORS[pillar];
  const isGoal = pillar === 'savings' || pillar === 'investment';
  const isEmpty = rowCount === 0;

  const totalForBar = isGoal
    ? Math.max(Math.abs(planned), 1)
    : Math.max(Math.abs(planned), 1);
  const filledForBar = Math.min(Math.abs(realized), totalForBar);

  const amountColor =
    !isGoal && realized < 0
      ? ('danger' as const)
      : !isGoal && realized > 0
        ? ('success' as const)
        : ('text' as const);

  const amount = {
    label: `${t('finance.list_view_realized')} / ${t('finance.list_view_planned')}`,
    value: `${formatFinanceAmount(realized)} / ${formatFinanceAmount(planned)}`,
    // Empty cards de-emphasize with the muted subtext token instead of
    // dimming the whole card: a card-level opacity composites subtext
    // toward the wallpaper and drops it below AA (2.3:1). The token
    // stays AA on the card in both themes.
    valueColor: (isEmpty ? 'subtext' : amountColor) as 'danger' | 'success' | 'text' | 'subtext',
  };

  return (
    <DataCard
      leadingColor={accent}
      title={pillarLabel(pillar)}
      meta={[
        {
          label: t('finance.list_view_categories_count').replace('{n}', String(rowCount)),
          value: '—',
        },
      ]}
      amount={amount}
      progress={{
        ratio: filledForBar / totalForBar,
        color: accent,
      }}
      hint={t('finance.list_view_view_more')}
      onPress={onPress}
      accessibilityLabel={pillarLabel(pillar)}
    />
  );
}

export function PillarCardsView({ tree, pillarTotals, onPillarPress }: PillarCardsViewProps) {
  const grouped = useMemo(() => {
    const byPillar: Record<
      Pillar,
      { planned: number; realized: number; count: number }
    > = {
      income: { planned: 0, realized: 0, count: 0 },
      expense: { planned: 0, realized: 0, count: 0 },
      savings: { planned: 0, realized: 0, count: 0 },
      investment: { planned: 0, realized: 0, count: 0 },
    };
    const counts = countVisibleRows(tree);
    for (const n of tree.nodes) {
      if (n.isContainer) continue;
      if (n.pillar === 'savings') {
        byPillar.savings.planned += n.byPillar?.savings.planned ?? n.planned;
        byPillar.savings.count += 1;
      } else if (n.pillar === 'investment') {
        byPillar.investment.planned += n.byPillar?.investment.planned ?? n.planned;
        byPillar.investment.count += 1;
      } else {
        // Income/expense: add the PILLAR-scoped planned for each
        // category that has items of that pillar (via the engine's
        // category ID sets). A mixed-pillar category like alquiler
        // contributes its income planned to the income card and its
        // expense planned to the expense card — never its signed net.
        if (tree.incomeCategoryIds.includes(n.categoryId)) {
          byPillar.income.planned += n.byPillar?.income.planned ?? n.planned;
        }
        if (tree.expenseCategoryIds.includes(n.categoryId)) {
          byPillar.expense.planned += n.byPillar?.expense.planned ?? n.planned;
        }
      }
    }
    byPillar.income.count = counts.income;
    byPillar.expense.count = counts.expense;
    byPillar.savings.count = counts.savings;
    byPillar.investment.count = counts.investment;
    return byPillar;
  }, [tree]);

  return (
    <View style={styles.container}>
      {PILLAR_ORDER.map((pillar) => {
        const stats = grouped[pillar];
        // Use the pillar-scoped R from `computeRealizedForPillar`
        // (same as the bubble view) so the card matches the
        // bubble view's anchor / peer R.
        const realized = pillarTotals[pillar];
        return (
          <PillarCard
            key={pillar}
            pillar={pillar}
            rowCount={stats.count}
            realized={realized}
            planned={stats.planned}
            onPress={() => onPillarPress(pillar)}
          />
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 12,
    paddingBottom: 24,
  },
});
