import { t, getLocale } from '@/i18n';
import type { UpcomingRecurringEntry } from '@/lib/repositories/finance/recurringRepository';
import { Body, DataCard } from '@/shared/ui/components';
import { useTheme } from '@/shared/ui/theme';
import { ChevronDown, ChevronRight, ChevronUp } from 'lucide-react-native';
import { useCallback, useMemo, useState } from 'react';
import { LayoutAnimation, Platform, Pressable, StyleSheet, UIManager, View } from 'react-native';

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

export type { UpcomingRecurringEntry };

type Props = {
  entries: UpcomingRecurringEntry[];
  accountNameMap: Map<string, string>;
  onCreateFromRecurring: (item: UpcomingRecurringEntry) => void;
};

function formatDayKey(dayKey: string): string {
  const [y, m, d] = dayKey.split('-').map(Number);
  if (!y || !m || !d) return dayKey;
  const date = new Date(y, m - 1, d);
  const locale = getLocale();
  return new Intl.DateTimeFormat(locale === 'es' ? 'es' : 'en', { day: 'numeric', month: 'short' }).format(date);
}

function getSubtitle(item: UpcomingRecurringEntry): string {
  const freq = item.frequency ?? 'monthly';
  let freqLabel = t('finance.frequency_monthly');
  if (freq === 'manual') freqLabel = t('finance.frequency_manual');
  else if (freq === 'daily') freqLabel = t('finance.frequency_daily');
  else if (freq === 'weekly') freqLabel = t('finance.frequency_weekly');
  else if (freq === 'semiMonthly') freqLabel = t('finance.frequency_semiMonthly');
  else if (freq === 'intervalMonths')
    freqLabel = t('finance.every_n_months').replace('N', String(item.interval ?? 2));
  else if (freq === 'yearly') freqLabel = t('finance.frequency_yearly');
  else if (freq === 'intervalYears')
    freqLabel = t('finance.every_n_years').replace('N', String(item.interval ?? 2));

  return `${freqLabel} · ${formatDayKey(item.nextDayKey)}`;
}

export function TransactionsUpcomingSection({ entries, accountNameMap, onCreateFromRecurring }: Props) {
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
      ? t('finance.scheduled_transactions_one')
      : t('finance.scheduled_transactions_other', { count: entries.length });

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
            <UpcomingRow
              key={`${item.recurringId}:${item.nextDayKey}`}
              item={item}
              subtitle={getSubtitle(item)}
              accountName={accountNameMap.get(item.accountId)}
              onPress={onCreateFromRecurring}
            />
          ))}
        </View>
      )}
    </View>
  );
}

function UpcomingRow({
  item,
  subtitle,
  accountName,
  onPress,
}: {
  item: UpcomingRecurringEntry;
  subtitle: string;
  accountName?: string;
  onPress: (item: UpcomingRecurringEntry) => void;
}) {
  // useTheme remainder: lucide chevron icon color prop takes a string, not a var.
  const { colors } = useTheme();
  const isIncome = item.kind === 'income';
  const badge = accountName ? { label: accountName, tone: 'neutral' as const } : undefined;

  return (
    <Pressable
      onPress={() => onPress(item)}
      accessibilityLabel={t('finance.create_transaction_from_scheduled', { name: item.name })}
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
