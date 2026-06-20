import { t } from '@/i18n';
import { Body, Caption, IconButton } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { Pencil } from 'lucide-react-native';
import { Text, View, type StyleProp, type ViewStyle } from 'react-native';

import type { FinanceTransactionRowItem } from '../../types/finance.types';
import { formatFinanceTransactionAmount, getFinanceTransactionIcon } from '../../utils';

type FinanceTransactionRowProps = FinanceTransactionRowItem & {
  style?: StyleProp<ViewStyle>;
  onEdit?: () => void;
};

export function FinanceTransactionRow({ tx, categoryName, detail, style, onEdit }: FinanceTransactionRowProps) {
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
        <Body style={styles.name}>{tx.name || categoryName || t('finance.transaction_singular')}</Body>
        <Caption color="subtext" style={styles.meta}>{tx.name ? categoryName : detail}</Caption>
      </View>
      <View style={styles.amountWrapper}>
        <Body
          numberOfLines={1}
          adjustsFontSizeToFit={true}
          style={[styles.amount, { color: amountColor }]}
        >
          {formatFinanceTransactionAmount(tx.amount, tx.kind)}
        </Body>
        {onEdit && (
          <IconButton
            icon={<Pencil size={16} />}
            tone="edit"
            onPress={onEdit}
            accessibilityLabel={t('finance.edit_transaction')}
          />
        )}
      </View>
    </View>
  );
}

const styles = {
  row: {
    flexDirection: 'row' as const,
    flexWrap: 'wrap' as const,
    alignItems: 'center' as const,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderTopWidth: 0.5,
    rowGap: 8,
    columnGap: 8,
  },
  iconWrapper: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  icon: {
    fontSize: 20,
  },
  info: {
    flexGrow: 1,
    flexShrink: 1,
    minWidth: '55%' as const,
  },
  name: {
    fontWeight: '700' as const,
    marginBottom: 2,
  },
  meta: {},
  amountWrapper: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 8,
    marginLeft: 'auto' as const,
  },
  amount: {
    fontWeight: '700' as const,
    maxWidth: 120,
  },
};
