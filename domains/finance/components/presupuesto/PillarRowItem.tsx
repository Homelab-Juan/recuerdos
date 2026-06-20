import { t } from '@/i18n';
import { DataCard } from '@/ui/components/DataCard';
import { useTheme } from '@/ui/theme';
import { View } from 'react-native';

import { formatFinanceAmount } from '../../utils';
import type { PillarViewRow } from '../../hooks/usePillarBubbleView';

const PILLAR_COLORS: Record<'income' | 'expense' | 'savings' | 'investment', string> = {
  income: '#22C55E',
  expense: '#EF4444',
  savings: '#3B82F6',
  investment: '#F59E0B',
};

export function RealPlannedPendingBar({
  realized,
  planned,
  pending,
  accent,
}: {
  realized: number;
  planned: number;
  pending: number;
  accent: string;
}) {
  const { colors } = useTheme();
  const plannedAbs = Math.abs(planned);
  const realizedAbs = Math.min(Math.abs(realized), plannedAbs);
  const pendingAbs = Math.abs(pending);
  const total = plannedAbs + pendingAbs;
  if (total <= 0) return null;
  const realizedRatio = plannedAbs > 0 ? realizedAbs / total : 0;
  const pendingRatio = pendingAbs / total;

  return (
    <View
      style={[
        styles.barTrack,
        { backgroundColor: colors.border },
      ]}
    >
      <View
        style={[
          styles.barSegment,
          {
            width: `${Math.round(realizedRatio * 100)}%`,
            backgroundColor: accent,
          },
        ]}
      />
      <View
        style={[
          styles.barSegment,
          {
            width: `${Math.round(pendingRatio * 100)}%`,
            backgroundColor: accent + '60',
          },
        ]}
      />
    </View>
  );
}

export function PillarRowItem({
  row,
  accentColor,
  onPress,
}: {
  row: PillarViewRow;
  accentColor: string;
  onPress?: (row: PillarViewRow) => void;
}) {
  const { colors } = useTheme();
  const isGoal = !!row.goalId;
  const isShared = row.isShared === true;

  const subtitle = isGoal && row.monthsUntilTarget !== undefined
    ? `${row.monthsUntilTarget}m`
    : undefined;

  const amountColor =
    !isGoal && row.realized < 0
      ? ('danger' as const)
      : !isGoal && row.realized > 0
        ? ('success' as const)
        : ('text' as const);

  return (
    <DataCard
      title={row.name}
      shared={isShared ? { compact: true } : false}
      subtitle={subtitle}
      leadingColor={accentColor}
      meta={[
        {
          label: t('finance.budget_p').toUpperCase(),
          value: formatFinanceAmount(row.planned),
        },
        {
          label: t('finance.budget_pending').toUpperCase(),
          value: row.pending !== 0 ? formatFinanceAmount(Math.abs(row.pending)) : '—',
        },
      ]}
      amount={{
        label: t('finance.budget_view_realized'),
        value: formatFinanceAmount(row.realized),
        valueColor: amountColor,
      }}
      onPress={onPress ? () => onPress(row) : undefined}
      accessibilityLabel={row.name}
    >
      {isGoal ? (
        <View
          style={[
            styles.barTrack,
            { backgroundColor: colors.border, marginTop: 4 },
          ]}
        >
          <View
            style={[
              styles.barSegment,
              {
                width: `${
                  row.planned > 0
                    ? Math.min(100, Math.round((row.realized / row.planned) * 100))
                    : 0
                }%`,
                backgroundColor: accentColor,
              },
            ]}
          />
        </View>
      ) : (
        <RealPlannedPendingBar
          realized={row.realized}
          planned={row.planned}
          pending={row.pending}
          accent={accentColor}
        />
      )}
    </DataCard>
  );
}

export { PILLAR_COLORS };

const styles = {
  barTrack: {
    flexDirection: 'row' as const,
    height: 6,
    borderRadius: 3,
    overflow: 'hidden' as const,
  },
  barSegment: {
    height: '100%' as const,
  },
};
