import { useKeyboardAction } from '@/components/ui/KeyboardToolbar';
import { t } from '@/i18n';
import { Body, Button, Caption, Chip, EmptyState, Micro, ThemedCard } from '@/ui/components';
import { Screen } from '@/ui/layout';
import { useTheme } from '@/ui/theme';
import { Keyboard, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { FinanceAmountField, FinanceTransactionRow } from '../components';
import { useFinanceTransactions } from '../hooks';
import type { FinanceTransactionFilter } from '../hooks';

type FinanceKindFull = 'income' | 'expense' | 'transfer' | 'saving' | 'loan_payment';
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
  const {
    isLoading,
    filter,
    setFilter,
    groupedTransactions,
    form,
  } = useFinanceTransactions();

  useKeyboardAction(t('common.save'), () => Keyboard.dismiss());

  if (isLoading) {
    return (
      <Screen scrollable keyboardAware bottomOffset={79} safeAreaEdges={['left', 'right']}>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <Body>{t('common.loading')}</Body>
        </View>
      </Screen>
    );
  }

  return (
    <Screen scrollable keyboardAware bottomOffset={79} safeAreaEdges={['left', 'right']}>
      <View style={styles.filterRow}>
        {FILTERS.map((f) => (
          <FilterChip key={f} label={getFilterLabel(f)} active={filter === f} onPress={() => setFilter(f)} />
        ))}
      </View>

      <ThemedCard style={styles.formCard}>
        <Body style={styles.formTitle}>
          {form.editingId ? t('finance.edit_transaction') : t('finance.add_transaction')}
        </Body>

        <FinanceAmountField value={form.amountText} onChangeText={form.setAmountText} />

        <Micro color="subtext" style={styles.fieldLabel}>{t('finance.kind').toUpperCase()}</Micro>
        <View style={styles.chipRow}>
          {ALL_KINDS.map((k) => (
            <KindChip key={k} label={getKindLabel(k)} active={form.kind === k} onPress={() => form.setKind(k)} />
          ))}
        </View>

        <View style={styles.twoCol}>
          <View style={styles.halfCol}>
            <Micro color="subtext" style={styles.fieldLabel}>{t('finance.day_key').toUpperCase()}</Micro>
            <TextInput
              value={form.dayKey}
              onChangeText={form.setDayKey}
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
              onPress={form.handleAccountCycle}
            >
              <Caption style={[styles.fieldInputText, { color: form.accountId ? colors.text : colors.subtext }]}>
                {form.selectedAccount?.name ?? t('finance.primary_account')}
              </Caption>
            </Pressable>
          </View>
        </View>

        <Micro color="subtext" style={styles.fieldLabel}>{t('finance.category').toUpperCase()}</Micro>
        <TextInput
          value={form.categoryText}
          onChangeText={form.setCategoryText}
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

        {form.kind === 'transfer' && (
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
              onPress={form.handleToAccountCycle}
            >
              <Caption style={[styles.fieldInputText, { color: form.toAccountId ? colors.text : colors.subtext }]}>
                {accountList.find((a) => a.id === form.toAccountId)?.name ?? t('finance.select_account')}
              </Caption>
            </Pressable>
          </>
        )}

        <Micro color="subtext" style={styles.fieldLabel}>{t('finance.split_group_optional').toUpperCase()}</Micro>
        <TextInput
          value={form.splitGroupId}
          onChangeText={form.setSplitGroupId}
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
            label={form.editingId ? t('common.save') : t('finance.add_transaction')}
            variant="primary"
            onPress={form.onSubmit}
            disabled={form.isSubmitting}
          />
        </View>

        {form.editingId && (
          <View style={styles.cancelBtn}>
            <Button label={t('common.cancel')} variant="secondary" onPress={form.resetForm} />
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
                onLongPress={() => form.setEditingTransaction(transaction)}
              >
                <FinanceTransactionRow {...transaction} />
              </Pressable>
            ))}
          </ThemedCard>
        </View>
      ))}

      {groupedTransactions.length === 0 && (
        <View style={styles.emptyContainer}>
          <EmptyState
            title={t('finance.no_transactions')}
            actionLabel={t('finance.add_transaction')}
          />
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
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
  emptyContainer: {
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  loadingCard: {
    marginHorizontal: 16,
    marginBottom: 16,
    minHeight: 150,
  },
  loadingContent: {
    alignItems: 'center',
    gap: 12,
    padding: 24,
  },
});