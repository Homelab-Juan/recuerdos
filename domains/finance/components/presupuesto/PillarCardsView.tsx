import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';

import { t } from '@/i18n';
import { DataCard } from '@/ui/components/DataCard';

import { formatFinanceAmount } from '../../utils';
import type { PillarView, PillarViewRow } from '../../hooks/usePillarBubbleView';

export type PillarCardsViewProps = {
  view: PillarView;
  onPillarPress: (pillar: 'income' | 'expense' | 'savings' | 'investment') => void;
};

const PILLAR_ORDER: Array<'income' | 'expense' | 'savings' | 'investment'> = [
  'income',
  'expense',
  'savings',
  'investment',
];

const PILLAR_COLORS: Record<'income' | 'expense' | 'savings' | 'investment', string> = {
  income: '#22C55E',
  expense: '#EF4444',
  savings: '#3B82F6',
  investment: '#F59E0B',
};

const PILLAR_EMOJI: Record<'income' | 'expense' | 'savings' | 'investment', string> = {
  income: '',
  expense: '',
  savings: '',
  investment: '',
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

function buildStatusSummary(
  rows: PillarViewRow[],
  pillar: 'savings' | 'investment',
): string | null {
  const goalRows = rows.filter((r) => r.goalId);
  if (goalRows.length === 0) return null;
  const counts: Record<'on_track' | 'behind' | 'ahead', number> = {
    on_track: 0,
    behind: 0,
    ahead: 0,
  };
  for (const r of goalRows) {
    if (r.goalStatus) counts[r.goalStatus] += 1;
  }
  const parts: string[] = [];
  if (counts.on_track > 0) parts.push(`${counts.on_track} ${t('finance.goal_status_on_track').toLowerCase()}`);
  if (counts.behind > 0) parts.push(`${counts.behind} ${t('finance.goal_status_behind').toLowerCase()}`);
  if (counts.ahead > 0) parts.push(`${counts.ahead} ${t('finance.goal_status_ahead').toLowerCase()}`);
  return parts.length > 0 ? parts.join(', ') : null;
}

function PillarCard({
  pillar,
  rowCount,
  realized,
  planned,
  savedValue,
  targetValue,
  statusSummary,
  onPress,
}: {
  pillar: 'income' | 'expense' | 'savings' | 'investment';
  rowCount: number;
  realized: number;
  planned: number;
  savedValue: number;
  targetValue: number;
  statusSummary: string | null;
  onPress: () => void;
}) {
  const accent = PILLAR_COLORS[pillar];
  const isGoal = pillar === 'savings' || pillar === 'investment';
  const isEmpty = rowCount === 0;

  const totalForBar = isGoal
    ? Math.max(targetValue, 1)
    : Math.max(Math.abs(planned), 1);
  const filledForBar = isGoal
    ? Math.min(savedValue, totalForBar)
    : Math.min(Math.abs(realized), totalForBar);

  const amountColor =
    !isGoal && realized < 0
      ? ('danger' as const)
      : !isGoal && realized > 0
        ? ('success' as const)
        : ('text' as const);

  const amount = isGoal
    ? {
        label: `${t('finance.list_view_saved')} / ${t('finance.list_view_target')}`,
        value: `${formatFinanceAmount(savedValue)} / ${formatFinanceAmount(targetValue)}`,
      }
    : {
        label: `${t('finance.list_view_realized')} / ${t('finance.list_view_planned')}`,
        value: `${formatFinanceAmount(realized)} / ${formatFinanceAmount(planned)}`,
        valueColor: amountColor,
      };

  return (
    <DataCard
      leadingColor={accent}
      title={`${PILLAR_EMOJI[pillar]} ${pillarLabel(pillar)}`}
      meta={[
        {
          label: t('finance.list_view_categories_count').replace('{n}', String(rowCount)),
          value: statusSummary ?? '—',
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
      style={isEmpty ? { opacity: 0.6 } : undefined}
    />
  );
}

export function PillarCardsView({ view, onPillarPress }: PillarCardsViewProps) {
  const grouped = useMemo(() => {
    const byPillar: Record<
      'income' | 'expense' | 'savings' | 'investment',
      PillarViewRow[]
    > = { income: [], expense: [], savings: [], investment: [] };
    for (const r of view.rows) {
      byPillar[r.pillar].push(r);
    }
    return byPillar;
  }, [view.rows]);

  return (
    <View style={styles.container}>
      {PILLAR_ORDER.map((pillar) => {
        const rows = grouped[pillar] ?? [];
        const totals = view.totalsByPillar[pillar];
        const isGoal = pillar === 'savings' || pillar === 'investment';
        const savedValue = isGoal
          ? rows.reduce((sum, r) => sum + Math.max(0, r.realized), 0)
          : 0;
        const targetValue = isGoal
          ? rows.reduce((sum, r) => sum + Math.max(0, r.planned * 1), 0)
          : 0;
        const statusSummary = isGoal ? buildStatusSummary(rows, pillar) : null;
        return (
          <PillarCard
            key={pillar}
            pillar={pillar}
            rowCount={rows.filter((r) => !r.isContainer).length}
            realized={totals.realized}
            planned={totals.planned}
            savedValue={savedValue}
            targetValue={Math.max(targetValue, savedValue)}
            statusSummary={statusSummary}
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
