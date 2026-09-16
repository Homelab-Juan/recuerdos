import { t } from '@/i18n';
import { DataCard } from '@/shared/ui/components/DataCard';
import { Body, Caption } from '@/shared/ui/components/Typography';
import { useTheme } from '@/shared/ui/theme';
import { ChevronDown, ChevronUp, Pencil } from 'lucide-react-native';
import { View, type StyleProp, type ViewStyle } from 'react-native';

import type { FinanceTransactionRowItem } from '../../types/finance.types';
import { formatFinanceSignedAmount, formatFinanceTransactionAmount } from '../../utils';
import { TransactionAttributeBadge } from './TransactionAttributeBadge';

type FinanceTransactionRowProps = FinanceTransactionRowItem & {
  style?: StyleProp<ViewStyle>;
  onEdit?: () => void;
  splitCount?: number;
  expanded?: boolean;
  onToggleExpand?: () => void;
  /**
   * Set to `true` for rows that represent an expected-but-not-yet-
   * posted recurring transaction. The row renders a small
   * "pendiente" tag next to the amount; otherwise the styling is
   * identical to a posted row (per the bubble redesign spec: the
   * "pendiente" label is metadata, not styling).
   */
  pending?: boolean;
  /**
   * LA2 (FULL_UI_AUDIT_FINDINGS.md §6.2): compact mobile row. Hides the
   * running-balance caption and the cycle-attribution badge row; the row
   * keeps name, category, account, amount, and the edit action.
   */
  compact?: boolean;
};

export function FinanceTransactionRow({
  tx,
  categoryName,
  accountName,
  storeName,
  style,
  onEdit,
  splitCount,
  expanded,
  onToggleExpand,
  pending,
  compact,
}: FinanceTransactionRowProps) {
  // useTheme remainder: lucide chevron icon colors take string values,
  // not vars.
  const { colors } = useTheme();
  const isSplitParent = splitCount !== undefined;

  const title = tx.isSplitChild
    ? tx.parentName?.trim() || categoryName || t('finance.transaction_singular')
    : tx.name?.trim()
      ? tx.name
      : categoryName || t('finance.transaction_singular');
  const isIncome = tx.kind === 'income';
  const isExpense = tx.kind === 'expense';
  const valueToneClass = isIncome ? 'text-success' : isExpense ? 'text-danger' : 'text-text';
  const amountDisplay = formatFinanceTransactionAmount(tx.amount, tx.kind);

  const subtitle = tx.isSplitChild
    ? t('finance.split_subtitle').replace('{category}', categoryName)
    : tx.name?.trim()
      ? storeName
        ? `${categoryName}\n${storeName}`
        : categoryName
      : storeName;

  const splitBadgeLabel = isSplitParent
    ? splitCount! > 1
      ? `${t("finance.split_badge")} · ${splitCount}`
      : t("finance.split_badge")
    : undefined;

  const handlePress = isSplitParent && onToggleExpand ? onToggleExpand : onEdit;

  const trailingActions = onEdit
    ? [
        {
          icon: <Pencil size={16} />,
          tone: 'edit' as const,
          onPress: onEdit,
          accessibilityLabel: t('finance.edit_transaction'),
        },
      ]
    : undefined;

  return (
    <View style={style}>
      {tx.transactionTime ? (
        <View style={timeStyles.row}>
          <View style={timeStyles.chip}>
            <Body style={timeStyles.text}>
              {tx.transactionTime}
            </Body>
          </View>
        </View>
      ) : null}
      <DataCard
        density="compact"
        title={title}
        subtitle={subtitle}
        onPress={handlePress}
        accessibilityLabel={title}
        badge={splitBadgeLabel ? { label: splitBadgeLabel, tone: 'primary' } : undefined}
        actions={trailingActions}
        trailing={
          <View style={{ alignItems: 'flex-end', gap: 2 }}>
            {accountName ? (
              <Caption color="subtext" style={{ fontSize: 12, lineHeight: 16 }}>
                {accountName}
              </Caption>
            ) : null}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Body
                className={valueToneClass}
                style={{
                  fontWeight: '700',
                  fontSize: 18,
                  textAlign: 'right',
                }}
              >
                {amountDisplay}
              </Body>
              {isSplitParent ? (
                expanded ? (
                  <ChevronUp size={16} color={colors.text} />
                ) : (
                  <ChevronDown size={16} color={colors.text} />
                )
              ) : null}
            </View>
            {!compact && !tx.isSplitChild && tx.runningBalanceAfter !== undefined ? (
              <Caption
                color="subtext"
                style={{ fontSize: 11, fontVariant: ['tabular-nums'], textAlign: 'right' }}
                accessibilityLabel={t('finance.running_balance', {
                  amount: formatFinanceSignedAmount(tx.runningBalanceAfter),
                })}
              >
                {t('finance.running_balance', {
                  amount: formatFinanceSignedAmount(tx.runningBalanceAfter),
                })}
              </Caption>
            ) : null}
            {pending ? (
              <View
                className="bg-card-alt"
                style={{
                  borderRadius: 6,
                  paddingHorizontal: 6,
                  paddingVertical: 2,
                  marginLeft: 6,
                }}
              >
                <Body color="subtext" style={{ fontSize: 10, fontWeight: '600' }}>
                  {t('finance.budget_pending')}
                </Body>
              </View>
            ) : null}
          </View>
        }
      />
      {!compact && (tx.excludeFromBudget || tx.cycleAttributionStatus) ? (
        <View style={{ paddingHorizontal: 12, paddingBottom: 4 }}>
          <TransactionAttributeBadge tx={tx} />
        </View>
      ) : null}
    </View>
  );
}

const timeStyles = {
  row: {
    paddingHorizontal: 12,
    paddingBottom: 2,
  } as const,
  chip: {
    alignSelf: 'flex-start' as const,
  },
  text: {
    fontVariant: ['tabular-nums'] as Array<'tabular-nums'>,
    fontSize: 14,
    fontWeight: '600' as const,
    opacity: 0.6,
  },
};
