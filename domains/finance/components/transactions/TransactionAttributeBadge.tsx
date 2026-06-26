import { t } from '@/i18n';
import { Body } from '@/shared/ui/components/Typography';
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
  const { colors } = useTheme();
  if (!tx.excludeFromBudget && tx.cycleAttributionStatus !== 'unattributed') {
    return null;
  }
  return (
    <View style={{ flexDirection: 'row', gap: 4, marginTop: 4 }}>
      {tx.cycleAttributionStatus === 'unattributed' ? (
        <View
          style={{
            paddingHorizontal: 8,
            paddingVertical: 2,
            borderRadius: 6,
            backgroundColor: colors.accentSoft,
            borderWidth: 1,
            borderColor: colors.accent,
          }}
          accessibilityLabel={t('finance.cycle_attribution_unattributed_tooltip')}
        >
          <Body style={{ fontSize: 10, fontWeight: '600', color: colors.text }}>
            {t('finance.cycle_attribution_unattributed_badge')}
          </Body>
        </View>
      ) : null}
      {tx.excludeFromBudget ? (
        <View
          style={{
            paddingHorizontal: 8,
            paddingVertical: 2,
            borderRadius: 6,
            backgroundColor: colors.cardAlt ?? colors.card,
            borderWidth: 1,
            borderColor: colors.border,
          }}
          accessibilityLabel={t('finance.exclude_from_budget_tooltip')}
        >
          <Body style={{ fontSize: 10, fontWeight: '600', color: colors.text }}>
            {t('finance.exclude_from_budget_badge')}
          </Body>
        </View>
      ) : null}
    </View>
  );
}
