import { t } from '@/i18n';
import { useCachedQuery } from '@/hooks/useCachedQuery';
import { api } from '@/lib/convex/queries';
import { Body, Button, Chip, EmptyState, Micro, ScreenHeader, ThemedCard } from '@/ui/components';
import { Screen } from '@/ui/layout';
import { useCallback, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { FinanceTransactionEditorModal, FinanceTransactionRow } from '../components';
import type { FinanceTransactionFilter } from '../hooks';
import { useFinanceScope, useFinanceTransactions } from '../hooks';
import type { FinanceTransactionRowItem } from '../types/finance.types';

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
      <Micro style={styles.filterChipText}>{label}</Micro>
    </Chip>
  );
}

export function MovimientosScreen() {
  const { isLoading, filter, setFilter, groupedTransactions, form } = useFinanceTransactions();
  const { getScopeQueryParams } = useFinanceScope();
  const scopeQueryParams = useMemo(() => getScopeQueryParams(), [getScopeQueryParams]);
  const hasTransactions = useCachedQuery(api["finance/dashboard"].hasAnyTransactions, scopeQueryParams);
  const [isTransactionModalOpen, setIsTransactionModalOpen] = useState(false);

  const openNewTransaction = useCallback(() => {
    form.resetForm();
    setIsTransactionModalOpen(true);
  }, [form]);

  const openTransactionForEdit = useCallback(
    (transaction: FinanceTransactionRowItem) => {
      form.setEditingTransaction(transaction);
      setIsTransactionModalOpen(true);
    },
    [form],
  );

  const closeTransactionModal = useCallback(() => {
    form.resetForm();
    setIsTransactionModalOpen(false);
  }, [form]);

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
    <>
      <Screen scrollable keyboardAware bottomOffset={79} safeAreaEdges={['left', 'right']}>
        <ScreenHeader title={t('finance.transactions')} variant="label" />

        <View style={styles.filterRow}>
          {FILTERS.map((f) => (
            <FilterChip key={f} label={getFilterLabel(f)} active={filter === f} onPress={() => setFilter(f)} />
          ))}
        </View>

        <View style={styles.actionsRow}>
          <Button label={t('finance.add_transaction')} variant="primary" fullWidth={false} onPress={openNewTransaction} />
        </View>

        {groupedTransactions.map((group) => (
          <View key={group.dayKey}>
            <Micro color="subtext" style={styles.dayHeader}>{group.label}</Micro>
            <ThemedCard style={styles.txList}>
              {group.items.map((transaction) => (
                <FinanceTransactionRow
                  key={transaction.tx.id}
                  {...transaction}
                  onEdit={() => openTransactionForEdit(transaction)}
                />
              ))}
            </ThemedCard>
          </View>
        ))}

        {groupedTransactions.length === 0 && (
          <View style={styles.emptyContainer}>
            <EmptyState
              title={t('finance.no_transactions')}
              actionLabel={t('finance.add_transaction')}
              onAction={openNewTransaction}
            />
          </View>
        )}
      </Screen>

      <FinanceTransactionEditorModal
        visible={isTransactionModalOpen}
        onClose={closeTransactionModal}
        form={form}
        allowInitialBalance={!hasTransactions}
      />
    </>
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
  actionsRow: {
    marginHorizontal: 16,
    marginBottom: 12,
    alignItems: 'flex-start',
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
  emptyContainer: {
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
});
