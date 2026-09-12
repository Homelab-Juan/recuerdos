import { t } from '@/i18n';
import type { ManualRecurringEntry } from '@/lib/repositories/finance/recurringRepository';
import { Body, DataCard } from '@/shared/ui/components';
import { useTheme } from '@/shared/ui/theme';
import { ChevronDown, ChevronRight, ChevronUp } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { LayoutAnimation, Platform, Pressable, StyleSheet, UIManager, View } from 'react-native';

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

export type { ManualRecurringEntry };

type Props = {
  entries: ManualRecurringEntry[];
  accountNameMap: Map<string, string>;
  categoryNameMap: Map<string, string>;
  onCreateFromManual: (item: ManualRecurringEntry) => void;
};

export function TransactionsManualSection({
  entries,
  accountNameMap,
  categoryNameMap,
  onCreateFromManual,
}: Props) {
  const [expanded, setExpanded] = useState(false);
  // useTheme remainder: lucide chevron icon color props take strings, not vars.
  const { colors } = useTheme();

  const toggle = useCallback(() => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setExpanded((prev) => !prev);
  }, []);

  if (entries.length === 0) return null;

  const countLabel =
    entries.length === 1
      ? t('finance.manual_transactions_one')
      : t('finance.manual_transactions_other', { count: entries.length });

  return (
    <View style={styles.wrapper}>
      <Pressable onPress={toggle} style={styles.header}>
        <Body style={{ fontWeight: '600' }}>{countLabel}</Body>
        {expanded ? (
          <ChevronUp size={18} color={colors.subtext} />
        ) : (
          <ChevronDown size={18} color={colors.subtext} />
        )}
      </Pressable>
      {expanded && (
        <View style={styles.list}>
          {entries.map((item) => (
            <ManualRow
              key={item.recurringId}
              item={item}
              subtitle={categoryNameMap.get(item.categoryId)}
              accountName={accountNameMap.get(item.accountId)}
              onPress={onCreateFromManual}
            />
          ))}
        </View>
      )}
    </View>
  );
}

function ManualRow({
  item,
  subtitle,
  accountName,
  onPress,
}: {
  item: ManualRecurringEntry;
  subtitle?: string;
  accountName?: string;
  onPress: (item: ManualRecurringEntry) => void;
}) {
  // useTheme remainder: lucide chevron icon color prop takes a string, not a var.
  const { colors } = useTheme();
  const isIncome = item.kind === 'income';
  const badge = accountName ? { label: accountName, tone: 'neutral' as const } : undefined;

  return (
    <Pressable
      onPress={() => onPress(item)}
      accessibilityLabel={t('finance.create_transaction_from_manual', { name: item.name })}
    >
      <DataCard
        density="compact"
        title={item.name}
        subtitle={subtitle}
        badge={badge}
        headerValue={{
          value: `${isIncome ? '+' : '-'}${Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(item.amount)} €`,
          valueColor: isIncome ? 'success' : 'danger',
        }}
        trailing={
          <View style={styles.chevron}>
            <ChevronRight size={18} color={colors.subtext} />
          </View>
        }
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    marginBottom: 4,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 8,
    paddingVertical: 10,
  },
  list: {
    gap: 8,
  },
  chevron: {
    marginLeft: 8,
  },
});
