import { t } from '@/i18n';
import { DataCard } from '@/shared/ui/components/DataCard';
import { Body, Caption } from '@/shared/ui/components/Typography';
import { useTheme } from '@/shared/ui/theme';
import { Pencil } from 'lucide-react-native';
import { View, type StyleProp, type ViewStyle } from 'react-native';

import type { FinanceTransactionRowItem } from '../../types/finance.types';
import { formatFinanceSignedAmount, formatFinanceTransactionAmount } from '../../utils';
import { SplitBadge } from './SplitBadge';
import { TransactionAttributeBadge } from './TransactionAttributeBadge';

type FinanceTransactionRowProps = FinanceTransactionRowItem & {
  style?: StyleProp<ViewStyle>;
  onEdit?: () => void;
  splitCount?: number;
  /**
   * Set to `true` for rows that represent an expected-but-not-yet-
   * posted recurring transaction. The row renders a small
   * "pendiente" tag next to the amount; otherwise the styling is
   * identical to a posted row (per the bubble redesign spec: the
   * "pendiente" label is metadata, not styling).
   */
  pending?: boolean;
};

export function FinanceTransactionRow({
  tx,
  categoryName,
  accountName,
  storeName,
  style,
  onEdit,
  splitCount,
  pending,
}: FinanceTransactionRowProps) {
  const { colors } = useTheme();
  const title = tx.isSplitChild
    ? tx.parentName?.trim() || categoryName || t('finance.transaction_singular')
    : tx.name?.trim()
      ? tx.name
      : categoryName || t('finance.transaction_singular');
  const isIncome = tx.kind === 'income';
  const isExpense = tx.kind === 'expense';
  const valueColor = isIncome
    ? colors.success
    : isExpense
      ? colors.danger
      : colors.text;
  const amountDisplay = formatFinanceTransactionAmount(tx.amount, tx.kind);

  const subtitle = tx.isSplitChild
    ? t('finance.split_subtitle').replace('{category}', categoryName)
    : tx.name?.trim()
      ? storeName
        ? `${categoryName}\n${storeName}`
        : categoryName
      : storeName;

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
        onPress={onEdit}
        accessibilityLabel={title}
        actions={
          onEdit
            ? [
                {
                  icon: <Pencil size={16} />,
                  tone: 'edit',
                  onPress: onEdit,
                  accessibilityLabel: t('finance.edit_transaction'),
                },
              ]
            : undefined
        }
        trailing={
          <View style={{ alignItems: 'flex-end', gap: 2 }}>
            {accountName ? (
              <Caption color="subtext" style={{ fontSize: 12, lineHeight: 16 }}>
                {accountName}
              </Caption>
            ) : null}
            <Body
              style={{
                fontWeight: '700',
                fontSize: 18,
                color: valueColor,
                textAlign: 'right',
              }}
            >
              {amountDisplay}
            </Body>
            {!tx.isSplitChild && tx.runningBalanceAfter !== undefined ? (
              <Caption color="subtext" style={{ fontSize: 11, fontVariant: ['tabular-nums'], textAlign: 'right' }}>
                {formatFinanceSignedAmount(tx.runningBalanceAfter)}
              </Caption>
            ) : null}
            {pending ? (
              <View style={pendingStyles.tag}>
                <Body style={pendingStyles.tagText}>
                  {t('finance.budget_pending')}
                </Body>
              </View>
            ) : null}
          </View>
        }
      />
      {tx.isSplitChild || splitCount ? (
        <View style={{ position: 'absolute', top: 8, right: 8 }}>
          <SplitBadge count={splitCount} />
        </View>
      ) : null}
      {tx.excludeFromBudget || tx.cycleAttributionStatus ? (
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

const pendingStyles = {
  tag: {
    backgroundColor: '#ece6d6',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    marginLeft: 6,
  },
  tagText: {
    fontSize: 10,
    color: '#8a8273',
    fontWeight: '600' as const,
  },
};
