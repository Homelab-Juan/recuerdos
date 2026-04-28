import { t } from '@/i18n';
import { type Id } from '@/lib/convex/queries';
import { Body, Button, Caption, Chip, Micro, ThemedCard, TitleXL } from '@/ui/components';
import { Screen } from '@/ui/layout';
import { useTheme } from '@/ui/theme';
import { useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { FinanceAmountField, FinanceTransactionRow } from '../components';
import { useFinanceTransactionsData, type FinanceTransactionFilter } from '../hooks';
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

type FilterType = FinanceTransactionFilter;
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


export function MovimientosScreen() {
  const { colors } = useTheme();
  const monthKey = toDayKey(new Date()).slice(0, 7);
  const [filter, setFilter] = useState<FilterType>('all');
  const {
    createTransaction,
    updateTransaction,
    accounts,
    leafCategories,
    groupedTransactions,
    txCount,
    monthLabel,
  } = useFinanceTransactionsData(monthKey, filter);
  const [editingId, setEditingId] = useState<Id<'trackerEvents'> | null>(null);
  const [dayKey, setDayKey] = useState(toDayKey(new Date()));
  const [kind, setKind] = useState<FinanceKindFull>('expense');
  const [accountId, setAccountId] = useState<Id<'trackerItems'> | undefined>(undefined);
  const [categoryText, setCategoryText] = useState('');
  const [categoryId, setCategoryId] = useState<Id<'trackerItems'> | undefined>(undefined);
  const [amountText, setAmountText] = useState('');
  const [toAccountId, setToAccountId] = useState<Id<'trackerItems'> | undefined>(undefined);
  const [splitGroupId, setSplitGroupId] = useState('');


  const selectedAccount = accounts.find((a) => a.id === accountId);

  const onSubmit = async () => {
    const amount = Number.parseFloat(amountText.replace(',', '.'));
    if (!accountId || !Number.isFinite(amount) || amount <= 0) return;
    if (!categoryId) return;
    if (kind === 'transfer' && (!toAccountId || accountId === toAccountId)) return;

    const payload = {
      dayKey,
      accountId,
      amount,
      categoryId,
      kind,
      ...(kind === 'transfer' && toAccountId ? { toAccountId } : {}),
      ...(splitGroupId.trim() ? { splitGroupId: splitGroupId.trim() } : {}),
    };

    if (editingId) {
      await updateTransaction({ transactionId: editingId, ...payload });
    } else {
      await createTransaction(payload);
    }

    setEditingId(null);
    setAmountText('');
    setSplitGroupId('');
    setCategoryText('');
    setCategoryId(undefined);
  };

  return (
    <Screen scrollable keyboardAware safeAreaEdges={['left', 'right', 'bottom']}>
      <View style={styles.header}>
        <TitleXL style={styles.pageTitle}>{t('finance.transactions')}</TitleXL>
        <Caption color="subtext" style={styles.pageSubtitle}>
          {monthLabel} · {txCount} {t('finance.transactions_count_suffix')}
        </Caption>
      </View>

      <View style={styles.filterRow}>
        {FILTERS.map((f) => (
          <FilterChip key={f} label={getFilterLabel(f)} active={filter === f} onPress={() => setFilter(f)} />
        ))}
      </View>

      <ThemedCard style={styles.formCard}>
        <Body style={styles.formTitle}>
          {editingId ? t('finance.edit_transaction') : t('finance.add_transaction')}
        </Body>

        <FinanceAmountField value={amountText} onChangeText={setAmountText} />

        <Micro color="subtext" style={styles.fieldLabel}>{t('finance.kind').toUpperCase()}</Micro>
        <View style={styles.chipRow}>
          {ALL_KINDS.map((k) => (
            <KindChip key={k} label={getKindLabel(k)} active={kind === k} onPress={() => setKind(k)} />
          ))}
        </View>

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

        <Micro color="subtext" style={styles.fieldLabel}>{t('finance.category').toUpperCase()}</Micro>
        <TextInput
          value={categoryText}
          onChangeText={(v) => {
            setCategoryText(v);
            const match = leafCategories.find((c) => c.name.toLowerCase().startsWith(v.toLowerCase()));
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

      {groupedTransactions.map((group) => (
        <View key={group.dayKey}>
          <Micro color="subtext" style={styles.dayHeader}>{group.label}</Micro>
          <ThemedCard style={styles.txList}>
            {group.items.map((transaction) => (
              <Pressable
                key={transaction.tx.id}
                onLongPress={() => {
                  setEditingId(transaction.tx.id);
                  setDayKey(transaction.tx.dayKey);
                  setKind(transaction.tx.kind);
                  setAccountId(transaction.tx.accountId);
                  setCategoryId(transaction.tx.categoryId);
                  setCategoryText(transaction.categoryName);
                  setAmountText(String(transaction.tx.amount));
                  setToAccountId(transaction.tx.toAccountId);
                  setSplitGroupId(transaction.tx.splitGroupId ?? '');
                }}
              >
                <FinanceTransactionRow {...transaction} />
              </Pressable>
            ))}
          </ThemedCard>
        </View>
      ))}

      {groupedTransactions.length === 0 && (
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
  emptyText: {
    padding: 32,
  },
});
