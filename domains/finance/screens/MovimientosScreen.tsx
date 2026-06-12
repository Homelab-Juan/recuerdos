import { useCachedQuery } from '@/hooks/useCachedQuery';
import { t } from '@/i18n';
import { api } from '@/lib/convex/queries';
import { Body, Button, Chip, EmptyState, Micro, ThemedCard } from '@/ui/components';
import { Screen } from '@/ui/layout';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, SectionList, StyleSheet, View } from 'react-native';
import { FinanceTransactionEditorModal, FinanceTransactionRow } from '../components';
import type { FinanceTransactionFilter } from '../hooks';
import { useFinanceScope, useFinanceTransactions } from '../hooks';
import type { FinanceTransactionDayGroup, FinanceTransactionRowItem } from '../types/finance.types';

type FilterType = FinanceTransactionFilter;
type FinanceTransactionSection = {
  title: string;
  data: FinanceTransactionDayGroup[];
};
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
  const { isLoading, isLoadingMore, filter, setFilter, groupedTransactions, loadMore, hasMore, form } = useFinanceTransactions();
  const { getScopeQueryParams } = useFinanceScope();
  const scopeQueryParams = useMemo(() => getScopeQueryParams(), [getScopeQueryParams]);
  const hasTransactions = useCachedQuery((api as any)['finance/dashboard'].hasAnyTransactions, scopeQueryParams);
  const [isTransactionModalOpen, setIsTransactionModalOpen] = useState(false);
  const listRef = useRef<SectionList<FinanceTransactionDayGroup, FinanceTransactionSection>>(null);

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

  const sections = useMemo<FinanceTransactionSection[]>(
    () => {
      return groupedTransactions.map((group) => ({
        title: group.label,
        data: [group],
      }));
    },
    [groupedTransactions],
  );

  useEffect(() => {
    if (isLoading) return;
    if (sections.length === 0) return;
    listRef.current?.scrollToLocation({ sectionIndex: 0, itemIndex: 0, viewPosition: 0, animated: false });
  }, [filter, isLoading, sections.length]);

  const handleEndReached = useCallback(() => {
    if (hasMore && !isLoadingMore) {
      loadMore();
    }
  }, [hasMore, isLoadingMore, loadMore]);

  const renderHeader = useCallback(
    () => {
      return (
        <View>
          <View style={styles.filterRow}>
            {FILTERS.map((f) => (
              <FilterChip
                key={f}
                label={getFilterLabel(f)}
                active={filter === f}
                onPress={() => setFilter(f)}
              />
            ))}
          </View>
          <View style={styles.actionsRow}>
            <Button
              label={t('finance.add_transaction')}
              variant="primary"
              fullWidth={false}
              onPress={openNewTransaction}
            />
          </View>
        </View>
      );
    },
    [filter, setFilter, openNewTransaction],
  );

  const renderFooter = useCallback(() => {
    if (!isLoadingMore) return null;
    return (
      <View style={styles.loadingFooter}>
        <ActivityIndicator size="small" />
      </View>
    );
  }, [isLoadingMore]);

  const renderEmpty = useCallback(() => {
    if (isLoading) return null;
    return (
      <View style={styles.emptyContainer}>
        <EmptyState
          title={t('finance.no_transactions')}
          actionLabel={t('finance.add_transaction')}
          onAction={openNewTransaction}
        />
      </View>
    );
  }, [isLoading, openNewTransaction]);

  const renderSectionHeader = useCallback(
    ({ section }: { section: FinanceTransactionSection }) => (
      <Micro color="subtext" style={styles.dayHeader}>
        {section.title}
      </Micro>
    ),
    [],
  );

  const renderItem = useCallback(
    ({ item: group }: { item: FinanceTransactionDayGroup }) => {
      return (
        <ThemedCard style={styles.txList}>
          {group.items.map((transaction) => (
            <FinanceTransactionRow
              key={transaction.tx.id}
              {...transaction}
              onEdit={() => openTransactionForEdit(transaction)}
            />
          ))}
        </ThemedCard>
      );
    },
    [openTransactionForEdit],
  );

  if (isLoading) {
    return (
      <Screen safeAreaEdges={['left', 'right']}>
        <View style={styles.loadingContainer}>
          <Body>{t('common.loading')}</Body>
        </View>
      </Screen>
    );
  }
  return (
    <>
      <Screen scrollable={false} padded={false} safeAreaEdges={['left', 'right']}>
          <SectionList
            ref={listRef}
            sections={sections}
            style={{ flex: 1 }}
            keyExtractor={(item) => item.dayKey}
            renderSectionHeader={renderSectionHeader}
            renderItem={renderItem}
            ListHeaderComponent={renderHeader}
            ListFooterComponent={renderFooter}
            ListEmptyComponent={renderEmpty}
            onEndReached={handleEndReached}
            onEndReachedThreshold={0.3}
            stickySectionHeadersEnabled
            contentContainerStyle={[styles.contentContainer, { flexGrow: 1 }]}
          />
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
  contentContainer: {
    paddingBottom: 16,
  },
  filterRow: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    gap: 12,
    marginBottom: 16,
    flexWrap: 'wrap',
  },
  filterChip: {
    paddingHorizontal: 8,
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
  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadingFooter: {
    paddingVertical: 16,
    alignItems: 'center',
  },
});
