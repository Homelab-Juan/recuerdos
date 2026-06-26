import { t } from '@/i18n';
import { DataCard } from '@/shared/ui/components/DataCard';
import { Body, Micro } from '@/shared/ui/components/Typography';
import { Pencil } from 'lucide-react-native';
import { View, type StyleProp, type ViewStyle } from 'react-native';

import type { FinanceTransactionRowItem } from '../../types/finance.types';
import { formatFinanceTransactionAmount } from '../../utils';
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
  const title = tx.isSplitChild
    ? tx.parentName?.trim() || categoryName || t('finance.transaction_singular')
    : tx.name?.trim()
      ? tx.name
      : categoryName || t('finance.transaction_singular');
  const isIncome = tx.kind === 'income';
  const isExpense = tx.kind === 'expense';
  const valueColor = isIncome
    ? ('success' as const)
    : isExpense
      ? ('danger' as const)
      : ('text' as const);

  const subtitle = tx.isSplitChild
    ? t('finance.split_subtitle').replace('{category}', categoryName)
    : tx.name?.trim()
      ? storeName
        ? `${categoryName} · ${storeName}`
        : categoryName
      : storeName;

  return (
    <View style={style}>
      <DataCard
        density="compact"
        title={title}
        subtitle={subtitle}
        badge={accountName ? { label: accountName, tone: 'neutral' } : undefined}
        headerValue={{
          value: formatFinanceTransactionAmount(tx.amount, tx.kind),
          valueColor,
        }}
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
          pending ? (
            <View style={pendingStyles.tag}>
              <Body style={pendingStyles.tagText}>
                {t('finance.budget_pending')}
              </Body>
            </View>
          ) : null
        }
      />
      {tx.isSplitChild || splitCount ? (
        <View style={{ position: 'absolute', top: 8, right: 8 }}>
          <SplitBadge count={splitCount} />
        </View>
      ) : null}
      {tx.transactionTime ? (
        <View style={timeChipStyles.row}>
          <View style={timeChipStyles.chip}>
            <Micro style={timeChipStyles.text}>
              {tx.transactionTime}
            </Micro>
          </View>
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

const timeChipStyles = {
  row: {
    flexDirection: 'row' as const,
    paddingHorizontal: 12,
    paddingTop: 4,
    gap: 6,
  },
  chip: {
    backgroundColor: 'rgba(0,0,0,0.04)',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  text: {
    fontVariant: ['tabular-nums'] as Array<'tabular-nums'>,
    opacity: 0.75,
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
