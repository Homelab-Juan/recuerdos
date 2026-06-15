import { useMemo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { t } from '@/i18n';
import { Body, Caption, ThemedCard } from '@/ui/components';
import { useTheme } from '@/ui/theme';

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
  const { colors } = useTheme();
  const accent = PILLAR_COLORS[pillar];
  const isGoal = pillar === 'savings' || pillar === 'investment';
  const isEmpty = rowCount === 0;

  const totalForBar = isGoal
    ? Math.max(targetValue, 1)
    : Math.max(Math.abs(planned), 1);
  const filledForBar = isGoal
    ? Math.min(savedValue, totalForBar)
    : Math.min(Math.abs(realized), totalForBar);

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [pressed && styles.cardPressed]}
      accessibilityRole="button"
      accessibilityLabel={pillarLabel(pillar)}
    >
      <ThemedCard
        style={[
          styles.card,
          isEmpty ? { backgroundColor: colors.card, opacity: 0.6 } : null,
        ]}
      >
        <View style={styles.row}>
          <View style={[styles.colorBand, { backgroundColor: accent }]} />
          <View style={styles.body}>
            <View style={styles.headerRow}>
              <View style={styles.headerLeft}>
                <Body style={styles.emoji}>{PILLAR_EMOJI[pillar]}</Body>
                <Body style={styles.title}>{pillarLabel(pillar)}</Body>
              </View>
              <Body style={[styles.viewMore, { color: colors.primary }]}>
                {t('finance.list_view_view_more')}
              </Body>
            </View>

            <View style={styles.totalsRow}>
              {isGoal ? (
                <>
                  <Body style={styles.amount}>
                    {formatFinanceAmount(savedValue)}{' '}
                    <Caption color="subtext">/ {formatFinanceAmount(targetValue)}</Caption>
                  </Body>
                  <Caption color="subtext" style={styles.amountCaption}>
                    {t('finance.list_view_saved')} / {t('finance.list_view_target')}
                  </Caption>
                </>
              ) : (
                <>
                  <Body
                    style={[
                      styles.amount,
                      {
                        color:
                          realized < 0
                            ? colors.danger
                            : realized > 0
                            ? colors.success
                            : colors.text,
                      },
                    ]}
                  >
                    {formatFinanceAmount(realized)}{' '}
                    <Caption color="subtext">/ {formatFinanceAmount(planned)}</Caption>
                  </Body>
                  <Caption color="subtext" style={styles.amountCaption}>
                    {t('finance.list_view_realized')} / {t('finance.list_view_planned')}
                  </Caption>
                </>
              )}
            </View>

            <View
              style={[
                styles.barTrack,
                { backgroundColor: colors.border },
              ]}
            >
              <View
                style={[
                  styles.barFill,
                  {
                    width: `${Math.round((filledForBar / totalForBar) * 100)}%`,
                    backgroundColor: accent,
                  },
                ]}
              />
            </View>

            <View style={styles.footerRow}>
              <Caption color="subtext">
                {t('finance.list_view_categories_count').replace('{n}', String(rowCount))}
              </Caption>
              {statusSummary ? (
                <Caption color="subtext" style={styles.statusPill}>
                  {statusSummary}
                </Caption>
              ) : null}
            </View>
          </View>
        </View>
      </ThemedCard>
    </Pressable>
  );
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
  card: {
    borderRadius: 14,
    marginVertical: 6,
  },
  cardPressed: {
    opacity: 0.85,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  colorBand: {
    width: 4,
    borderTopLeftRadius: 14,
    borderBottomLeftRadius: 14,
  },
  body: {
    flex: 1,
    paddingHorizontal: 12,
    paddingVertical: 12,
    gap: 8,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  emoji: {
    fontSize: 18,
  },
  title: {
    fontWeight: '700',
    fontSize: 16,
  },
  viewMore: {
    fontWeight: '600',
    fontSize: 13,
  },
  totalsRow: {
    gap: 2,
  },
  amount: {
    fontWeight: '700',
    fontSize: 18,
  },
  amountCaption: {
    fontSize: 11,
  },
  barTrack: {
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
  },
  barFill: {
    height: '100%',
    borderRadius: 3,
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  statusPill: {
    fontSize: 10,
  },
});
