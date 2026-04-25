import { t } from '@/i18n';
import { Body, Caption } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { Text, View, type StyleProp, type ViewStyle } from 'react-native';

import type { FinanceTransactionRowItem } from '../types/finance.types';
import { formatFinanceTransactionAmount, getFinanceTransactionIcon } from '../utils';

type FinanceTransactionRowProps = FinanceTransactionRowItem & {
  style?: StyleProp<ViewStyle>;
};

export function FinanceTransactionRow({ tx, categoryName, detail, style }: FinanceTransactionRowProps) {
  const { colors } = useTheme();
  const isIncome = tx.kind === 'income';
  const isExpense = tx.kind === 'expense';
  const amountColor = isIncome ? colors.success : isExpense ? colors.danger : colors.text;
  const icon = getFinanceTransactionIcon(categoryName, tx.kind);

  return (
    <View style={[styles.row, { borderTopColor: colors.border }, style]}>
      <View style={[styles.iconWrapper, { backgroundColor: colors.primarySoft }]}>
        <Text style={styles.icon}>{icon}</Text>
      </View>
      <View style={styles.info}>
        <Body style={styles.name}>{tx.name ?? categoryName ?? t('finance.transaction_singular')}</Body>
        <Caption color="subtext" style={styles.meta}>{detail}</Caption>
      </View>
      <Body style={[styles.amount, { color: amountColor }]}>{formatFinanceTransactionAmount(tx.amount, tx.kind)}</Body>
    </View>
  );
}

const styles = {
  row: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderTopWidth: 0.5,
  },
  iconWrapper: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    marginRight: 12,
  },
  icon: {
    fontSize: 20,
  },
  info: {
    flex: 1,
  },
  name: {
    fontWeight: '700' as const,
    marginBottom: 2,
  },
  meta: {},
  amount: {
    fontWeight: '700' as const,
  },
};