import { StyleSheet, View } from 'react-native';

import { t } from '@/i18n';
import { DataCard } from '@/ui/components/DataCard';
import { useTheme } from '@/ui/theme';
import { ChevronRight } from 'lucide-react-native';

import { formatFinanceAmount } from '../../utils';
import type { BudgetTreeNode } from '../../hooks/useBudgetTree';

const PILLAR_COLORS: Record<'income' | 'expense' | 'savings' | 'investment', string> = {
  income: '#22C55E',
  expense: '#EF4444',
  savings: '#3B82F6',
  investment: '#F59E0B',
};

export function RealPlannedBar({
  realized,
  planned,
  accent,
}: {
  realized: number;
  planned: number;
  accent: string;
}) {
  const { colors } = useTheme();
  const plannedAbs = Math.abs(planned);
  const realizedAbs = Math.min(Math.abs(realized), plannedAbs);
  if (plannedAbs <= 0 && realizedAbs <= 0) return null;
  const ratio = plannedAbs > 0 ? realizedAbs / plannedAbs : 0;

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
            width: `${Math.round(ratio * 100)}%`,
            backgroundColor: accent,
          },
        ]}
      />
    </View>
  );
}

export function PillarRowItem({
  node,
  accentColor,
  onPress,
}: {
  node: BudgetTreeNode;
  accentColor: string;
  onPress?: (node: BudgetTreeNode) => void;
}) {
  const { colors } = useTheme();
  const isGoal = node.pillar === 'savings' || node.pillar === 'investment';

  // The new engine folds pending recurring occurrences into
  // `realized` (the "as if already realized" semantic), so the
  // list view's "Realizado" is just `node.realized` — no separate
  // pending field to merge. Same data, same engine, same number
  // as the bubble view.
  const amountColor =
    !isGoal && node.realized < 0
      ? ('danger' as const)
      : !isGoal && node.realized > 0
        ? ('success' as const)
        : ('text' as const);

  return (
    <DataCard
      title={node.name}
      leadingColor={accentColor}
      meta={[
        {
          label: t('finance.budget_p').toUpperCase(),
          value: formatFinanceAmount(node.planned),
        },
      ]}
      amount={{
        label: t('finance.budget_view_realized'),
        value: formatFinanceAmount(node.realized),
        valueColor: amountColor,
      }}
      onPress={onPress ? () => onPress(node) : undefined}
      accessibilityLabel={node.name}
      trailing={node.childIds.length > 0 ? (
        <View style={styles.chevronWrap}>
          <ChevronRight size={18} color={colors.subtext} />
        </View>
      ) : undefined}
    >
      <RealPlannedBar
        realized={node.realized}
        planned={node.planned}
        accent={accentColor}
      />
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
  chevronWrap: {
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
};
