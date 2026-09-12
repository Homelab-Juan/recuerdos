import { t } from '@/i18n';
import { Badge } from '@/shared/ui/components/Badge';
import { useTheme } from '@/shared/ui/theme';
import { View } from 'react-native';

type Props = {
  tx: {
    excludeFromBudget?: boolean;
    cycleAttributionStatus?: 'unattributed';
  };
};

/**
 * Small pill badges shown next to a transaction row to surface
 * informational attributes:
 *   - `excludeFromBudget`: tx is excluded from bubbles/pillars/budget
 *     math (e.g. the auto-generated credit-card payment in the
 *     checking account).
 *   - `cycleAttributionStatus === "unattributed"`: tx's dayKey is
 *     outside any known billing cycle for the credit card (distant
 *     past or future). The badge is a hint, not a behavior change.
 *
 * Renders zero, one, or two badges in a horizontal flex row. The
 * caller is responsible for placement; this component just renders
 * the badges themselves.
 */
export function TransactionAttributeBadge({ tx }: Props) {
  // useTheme remainder: Badge style passthrough takes string values, not
  // vars (Badge has no className prop); cardAlt override keeps the pill
  // distinct from the default neutral tone.
  const { colors } = useTheme();
  if (!tx.excludeFromBudget && tx.cycleAttributionStatus !== 'unattributed') {
    return null;
  }
  return (
    <View style={{ flexDirection: 'row', gap: 4, marginTop: 4 }}>
      {tx.cycleAttributionStatus === 'unattributed' ? (
        <Badge
          tone="accent"
          label={t('finance.cycle_attribution_unattributed_badge')}
          accessibilityLabel={t('finance.cycle_attribution_unattributed_tooltip')}
          style={{ borderRadius: 6 }}
        />
      ) : null}
      {tx.excludeFromBudget ? (
        <Badge
          tone="neutral"
          label={t('finance.exclude_from_budget_badge')}
          accessibilityLabel={t('finance.exclude_from_budget_tooltip')}
          style={{ borderRadius: 6, backgroundColor: colors.cardAlt ?? colors.card }}
        />
      ) : null}
    </View>
  );
}
