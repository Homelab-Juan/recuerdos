import { t } from '@/i18n';
import { DataCard } from '@/ui/components/DataCard';
import { Pencil } from 'lucide-react-native';
import { View, type StyleProp, type ViewStyle } from 'react-native';

import type { FinanceTransactionRowItem } from '../../types/finance.types';
import { formatFinanceTransactionAmount } from '../../utils';

type FinanceTransactionRowProps = FinanceTransactionRowItem & {
  style?: StyleProp<ViewStyle>;
  onEdit?: () => void;
};

export function FinanceTransactionRow({
  tx,
  categoryName,
  accountName,
  storeName,
  style,
  onEdit,
}: FinanceTransactionRowProps) {
  const title = tx.name?.trim() ? tx.name : categoryName || t('finance.transaction_singular');
  const isIncome = tx.kind === 'income';
  const isExpense = tx.kind === 'expense';
  const valueColor = isIncome
    ? ('success' as const)
    : isExpense
      ? ('danger' as const)
      : ('text' as const);

  const subtitle = tx.name?.trim()
    ? storeName
      ? `${categoryName} · ${storeName}`
      : categoryName
    : storeName;

  return (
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
      style={style}
    />
  );
}
