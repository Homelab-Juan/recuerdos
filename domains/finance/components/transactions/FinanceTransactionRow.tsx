import { t } from '@/i18n';
import { DataCard } from '@/ui/components/DataCard';
import { Pencil } from 'lucide-react-native';
import { Pressable, View, type StyleProp, type ViewStyle } from 'react-native';

import type { FinanceTransactionRowItem } from '../../types/finance.types';
import { formatFinanceTransactionAmount } from '../../utils';
import { SplitBadge } from './SplitBadge';

type FinanceTransactionRowProps = FinanceTransactionRowItem & {
  style?: StyleProp<ViewStyle>;
  onEdit?: () => void;
  onLongPress?: () => void;
  splitCount?: number;
};

export function FinanceTransactionRow({
  tx,
  categoryName,
  accountName,
  storeName,
  style,
  onEdit,
  onLongPress,
  splitCount,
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
    <Pressable
      style={style}
      onLongPress={onLongPress}
      delayLongPress={350}
    >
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
      />
      {tx.isSplitChild || splitCount ? (
        <View style={{ position: 'absolute', top: 8, right: 8 }}>
          <SplitBadge count={splitCount} />
        </View>
      ) : null}
    </Pressable>
  );
}
