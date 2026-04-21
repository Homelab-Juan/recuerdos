import { useCachedQuery } from '@/hooks/useCachedQuery';
import { getLocale, t } from '@/i18n';
import { api, type Id } from '@/lib/convex/queries';
import { Body, Button, Caption, Chip, Micro, ThemedCard, TitleXL } from '@/ui/components';
import { Screen } from '@/ui/layout';
import { useTheme } from '@/ui/theme';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useAccounts, useFinanceDashboard, useFinanceScope, useTransactions } from '../hooks';
import type { FinanceTransactionKind } from '../types/finance.types';
import { toDayKey } from '../utils';

type FinanceKindFull = FinanceTransactionKind;
const ALL_KINDS: readonly FinanceKindFull[] = ['income', 'expense', 'transfer', 'saving', 'loan_payment'];
function getKindLabel(kind: FinanceKindFull): string {
  switch (kind) {
    case 'income':
      return t('finance.kind_income');
    case 'expense':
      return t('finance.kind_expense');
    case 'transfer':
      return t('finance.kind_transfer');
    case 'saving':
      return t('finance.kind_saving');
    case 'loan_payment':
      return t('finance.kind_loan_payment');
    default:
      return kind;
  }
}

type FilterType = 'all' | FinanceKindFull;
const FILTERS: readonly FilterType[] = ['all', 'expense', 'income', 'transfer'];
function getFilterLabel(filter: FilterType): string {
  switch (filter) {
    case 'all':
      return t('finance.filter_all');
    case 'expense':
      return t('finance.filter_expense');
    case 'income':
      return t('finance.filter_income');
    case 'transfer':
      return t('finance.filter_transfer');
    default:
      return filter;
  }
}

function formatMonthYear(date: Date, month: 'short' | 'long' = 'short') {
  return new Intl.DateTimeFormat(getLocale(), { month, year: 'numeric' }).format(date);
}

const CATEGORY_ICONS: Record<string, string> = {
  income: '💼',
  expense: '🛒',
  transfer: '↔️',
  saving: '💙',
  loan_payment: '🏠',
  Alimentación: '🛒',
  Transporte: '⛽',
  Nómina: '💼',
  Gasolina: '⛽',
};

function KindChip({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <Chip selected={active} onPress={onPress} style={styles.chip}>
      <Caption style={styles.chipText}>{label}</Caption>
    </Chip>
  );
}

function FilterChip({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <Chip selected={active} onPress={onPress} style={styles.filterChip}>
      <Caption style={styles.filterChipText}>{label}</Caption>
    </Chip>
  );
}

function TransactionRow({ tx, categoryName }: { tx: any; categoryName: string }) {
  const { colors } = useTheme();
  const isIncome = tx.kind === 'income';
  const isExpense = tx.kind === 'expense';
  const sign = isIncome ? '+' : isExpense ? '-' : '';
  const amountColor = isIncome ? colors.success : isExpense ? colors.danger : colors.text;
  const icon = CATEGORY_ICONS[categoryName] ?? CATEGORY_ICONS[tx.kind] ?? '💳';

  return (
    <View style={[styles.txRow, { borderTopColor: colors.border }]}>
      <View style={[styles.txIconWrapper, { backgroundColor: colors.primarySoft }]}>
        <Text style={styles.txIcon}>{icon}</Text>
      </View>
      <View style={styles.txInfo}>
        <Body style={styles.txName}>{tx.name ?? categoryName ?? t('finance.transaction_singular')}</Body>
        <Caption color="subtext" style={styles.txMeta}>{categoryName}</Caption>
      </View>
      <Body style={[styles.txAmount, { color: amountColor }]}> 
        {sign}€{Math.abs(tx.amount).toFixed(2).replace('.', ',')}
      </Body>
    </View>
  );
}

export function MovimientosScreen() {
  const { colors } = useTheme();
  const { getScopeQueryParams } = useFinanceScope();
  const scopeQueryParams = useMemo(() => getScopeQueryParams(), [getScopeQueryParams]);
  const { monthKey } = useFinanceDashboard();
  const { transactions, createTransaction, updateTransaction, softDeleteTransaction } = useTransactions({ monthKey });
  const accounts = useAccounts();
  const categories = useCachedQuery(api.finance.listCategories, scopeQueryParams);

  const [filter, setFilter] = useState<FilterType>('all');
  const [editingId, setEditingId] = useState<Id<'trackerEvents'> | null>(null);
  const [dayKey, setDayKey] = useState(toDayKey(new Date()));
  const [kind, setKind] = useState<FinanceKindFull>('expense');
  const [accountId, setAccountId] = useState<Id<'trackerItems'> | undefined>(undefined);
  const [categoryText, setCategoryText] = useState('');
  const [categoryId, setCategoryId] = useState<Id<'trackerItems'> | undefined>(undefined);
  const [amountText, setAmountText] = useState('');
  const [toAccountId, setToAccountId] = useState<Id<'trackerItems'> | undefined>(undefined);
  const [splitGroupId, setSplitGroupId] = useState('');

  const categoryMap = useMemo(() => {
    const map = new Map<string, string>();
    (categories ?? []).forEach((c) => map.set(c.id, c.name));
    return map;
  }, [categories]);

  const leafCategories = useMemo(() => (categories ?? []).filter((c) => c.isLeaf), [categories]);

  const filteredTransactions = useMemo(() => {
    if (!transactions) return [];
    if (filter === 'all') return transactions;
    return transactions.filter((tx) => tx.kind === filter);
  }, [transactions, filter]);

  const groupedTransactions = useMemo(() => {
    const groups: Record<string, typeof filteredTransactions> = {};
    for (const tx of filteredTransactions) {
      if (!groups[tx.dayKey]) groups[tx.dayKey] = [];
      groups[tx.dayKey].push(tx);
    }
    return Object.entries(groups).sort(([a], [b]) => b.localeCompare(a));
  }, [filteredTransactions]);

  const formatDayLabel = (dk: string) => {
    const today = new Date().toISOString().slice(0, 10);
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    const [y, m, d] = dk.split('-').map((part) => parseInt(part, 10));
    const date = new Date(y, m - 1, d);
    const dayMonth = new Intl.DateTimeFormat(getLocale(), { day: 'numeric', month: 'short' }).format(date);
    if (dk === today) return `${t('common.day_today').toUpperCase()} · ${dayMonth}`;
    if (dk === yesterday) return `${t('finance.yesterday').toUpperCase()} · ${dayMonth}`;
    return dayMonth;
  };

  const selectedAccount = (accounts ?? []).find((a) => a.id === accountId);

  const onSubmit = async () => {
    const amount = Number.parseFloat(amountText.replace(',', '.'));
    if (!accountId || !Number.isFinite(amount) || amount <= 0) return;
    if (kind !== 'transfer' && !categoryId) return;
    if (kind === 'transfer' && (!toAccountId || accountId === toAccountId)) return;

    const payload = {
      groupId: scopeQueryParams.scope === 'group' ? scopeQueryParams.groupId : undefined,
      dayKey,
      accountId,
      amount,
      categoryId: kind === 'transfer' ? undefined : categoryId,
      kind,
      ...(kind === 'transfer' && toAccountId ? { toAccountId } : {}),
      ...(splitGroupId.trim() ? { splitGroupId: splitGroupId.trim() } : {}),
    };

    if (editingId) {
      // @ts-ignore
      await updateTransaction({ transactionId: editingId, ...payload });
    } else {
      // @ts-ignore
      await createTransaction(payload);
    }

    setEditingId(null);
    setAmountText('');
    setSplitGroupId('');
    setCategoryText('');
    setCategoryId(undefined);
  };

  const txCount = (transactions ?? []).length;
  const [yr, mStr] = monthKey.split('-').map((part) => parseInt(part, 10));
  const monthLabel = formatMonthYear(new Date(yr, mStr - 1, 1));

  return (
    <Screen scrollable keyboardAware safeAreaEdges={['left', 'right', 'bottom']}>
      {/* Header */}
      <View style={styles.header}>
        <TitleXL style={styles.pageTitle}>{t('finance.transactions')}</TitleXL>
        <Caption color="subtext" style={styles.pageSubtitle}>
          {monthLabel} · {txCount} {t('finance.transactions_count_suffix')}
        </Caption>
      </View>

      {/* Filter chips */}
      <View style={styles.filterRow}>
        {FILTERS.map((f) => (
          <FilterChip key={f} label={getFilterLabel(f)} active={filter === f} onPress={() => setFilter(f)} />
        ))}
      </View>

      {/* New transaction form */}
      <ThemedCard style={styles.formCard}>
        <Body style={styles.formTitle}>
          {editingId ? t('finance.edit_transaction') : t('finance.add_transaction')}
        </Body>

        {/* Big amount */}
        <View style={styles.amountRow}>
          <Body color="subtext" style={styles.currencySymbol}>€</Body>
          <TextInput
            value={amountText}
            onChangeText={setAmountText}
            placeholder="0,00"
            placeholderTextColor={colors.subtext}
            keyboardType="decimal-pad"
            style={[styles.amountInput, { color: colors.text }]}
          />
        </View>

        {/* Kind */}
        <Micro color="subtext" style={styles.fieldLabel}>{t('finance.kind').toUpperCase()}</Micro>
        <View style={styles.chipRow}>
          {ALL_KINDS.map((k) => (
            <KindChip key={k} label={getKindLabel(k)} active={kind === k} onPress={() => setKind(k)} />
          ))}
        </View>

        {/* Date + Account */}
        <View style={styles.twoCol}>
          <View style={styles.halfCol}>
            <Micro color="subtext" style={styles.fieldLabel}>{t('finance.day_key').toUpperCase()}</Micro>
            <TextInput
              value={dayKey}
              onChangeText={setDayKey}
              style={[
                styles.fieldInput,
                {
                  color: colors.text,
                  borderColor: colors.border,
                  backgroundColor: colors.card,
                },
              ]}
              placeholder="YYYY-MM-DD"
              placeholderTextColor={colors.subtext}
            />
          </View>
          <View style={styles.halfCol}>
            <Micro color="subtext" style={styles.fieldLabel}>{t('finance.account').toUpperCase()}</Micro>
            <Pressable
              style={[
                styles.fieldInput,
                {
                  borderColor: colors.border,
                  backgroundColor: colors.card,
                  justifyContent: 'center',
                },
              ]}
              onPress={() => {
                const list = accounts ?? [];
                if (list.length === 0) return;
                const idx = list.findIndex((a) => a.id === accountId);
                setAccountId(list[(idx + 1) % list.length].id);
              }}
            >
              <Caption style={[styles.fieldInputText, { color: accountId ? colors.text : colors.subtext }]}>
                {selectedAccount?.name ?? t('finance.primary_account')}
              </Caption>
            </Pressable>
          </View>
        </View>

        {/* Category */}
        {kind !== 'transfer' && (
          <>
            <Micro color="subtext" style={styles.fieldLabel}>{t('finance.category').toUpperCase()}</Micro>
            <TextInput
              value={categoryText}
              onChangeText={(v) => {
                setCategoryText(v);
                const match = leafCategories.find((c) =>
                  c.name.toLowerCase().startsWith(v.toLowerCase()),
                );
                setCategoryId(match?.id);
              }}
              style={[
                styles.fieldInput,
                {
                  color: colors.text,
                  borderColor: colors.border,
                  backgroundColor: colors.card,
                },
              ]}
              placeholder={t('finance.category_placeholder')}
              placeholderTextColor={colors.subtext}
            />
          </>
        )}

        {/* Transfer to */}
        {kind === 'transfer' && (
          <>
            <Micro color="subtext" style={styles.fieldLabel}>{t('finance.to_account').toUpperCase()}</Micro>
            <Pressable
              style={[
                styles.fieldInput,
                {
                  borderColor: colors.border,
                  backgroundColor: colors.card,
                  justifyContent: 'center',
                },
              ]}
              onPress={() => {
                const list = (accounts ?? []).filter((a) => a.id !== accountId);
                if (list.length === 0) return;
                const idx = list.findIndex((a) => a.id === toAccountId);
                setToAccountId(list[(idx + 1) % list.length].id);
              }}
            >
              <Caption style={[styles.fieldInputText, { color: toAccountId ? colors.text : colors.subtext }]}>
                {(accounts ?? []).find((a) => a.id === toAccountId)?.name ?? t('finance.select_account')}
              </Caption>
            </Pressable>
          </>
        )}

        {/* Split group */}
        <Micro color="subtext" style={styles.fieldLabel}>{t('finance.split_group_optional').toUpperCase()}</Micro>
        <TextInput
          value={splitGroupId}
          onChangeText={setSplitGroupId}
          style={[
            styles.fieldInput,
            {
              color: colors.text,
              borderColor: colors.border,
              backgroundColor: colors.card,
            },
          ]}
          placeholder="Ej. compra-super-abril"
          placeholderTextColor={colors.subtext}
        />

        {/* Submit */}
        <View style={styles.submitBtn}>
          <Button
            label={editingId ? t('common.save') : t('finance.add_transaction')}
            variant="primary"
            onPress={onSubmit}
          />
        </View>

        {editingId && (
          <View style={styles.cancelBtn}>
            <Button label={t('common.cancel')} variant="secondary" onPress={() => setEditingId(null)} />
          </View>
        )}
      </ThemedCard>

      {/* Transactions grouped by day */}
      {groupedTransactions.map(([dk, txs]) => (
        <View key={dk}>
          <Micro color="subtext" style={styles.dayHeader}>{formatDayLabel(dk)}</Micro>
          <ThemedCard style={styles.txList}>
            {txs.map((tx: any) => (
              <Pressable
                key={tx.id}
                onLongPress={() => {
                  setEditingId(tx.id);
                  setDayKey(tx.dayKey);
                  setKind(tx.kind);
                  setAccountId(tx.accountId);
                  setCategoryId(tx.categoryId);
                  setCategoryText(categoryMap.get(tx.categoryId) ?? '');
                  setAmountText(String(tx.amount));
                  setToAccountId(tx.toAccountId);
                  setSplitGroupId(tx.splitGroupId ?? '');
                }}
              >
                <TransactionRow tx={tx} categoryName={categoryMap.get(tx.categoryId) ?? tx.kind} />
              </Pressable>
            ))}
          </ThemedCard>
        </View>
      ))}

      {filteredTransactions.length === 0 && (
        <Caption color="subtext" align="center" style={styles.emptyText}>{t('finance.no_transactions')}</Caption>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: {
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 12,
  },
  pageTitle: {},
  pageSubtitle: {
    marginTop: 2,
  },
  filterRow: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    gap: 8,
    marginBottom: 16,
    flexWrap: 'wrap',
  },
  filterChip: {
    paddingHorizontal: 4,
  },
  filterChipText: {
    fontWeight: '600',
  },
  formCard: {
    marginHorizontal: 16,
    marginBottom: 24,
  },
  formTitle: {
    fontWeight: '700',
    marginBottom: 16,
  },
  amountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 20,
    gap: 4,
  },
  currencySymbol: {
    fontSize: 28,
  },
  amountInput: {
    fontSize: 48,
    fontWeight: '700',
    letterSpacing: -1,
    minWidth: 120,
    textAlign: 'center',
  },
  fieldLabel: {
    letterSpacing: 0.8,
    marginBottom: 6,
    marginTop: 14,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    paddingHorizontal: 2,
  },
  chipText: {
    fontWeight: '500',
  },
  twoCol: {
    flexDirection: 'row',
    gap: 12,
  },
  halfCol: { flex: 1 },
  fieldInput: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 14,
    height: 48,
  },
  fieldInputText: {
    fontSize: 14,
  },
  submitBtn: {
    marginTop: 20,
  },
  cancelBtn: {
    marginTop: 10,
  },
  dayHeader: {
    letterSpacing: 0.8,
    paddingHorizontal: 20,
    paddingVertical: 10,
  },
  txList: {
    marginHorizontal: 16,
    marginBottom: 4,
  },
  txRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  txIconWrapper: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  txIcon: { fontSize: 20 },
  txInfo: { flex: 1 },
  txName: { fontWeight: '700', marginBottom: 2 },
  txMeta: {},
  txAmount: { fontWeight: '700' },
  emptyText: {
    padding: 32,
  },
});
