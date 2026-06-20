import { useCachedQuery } from '@/hooks/useCachedQuery';
import { t } from '@/i18n';
import { api } from '@/lib/convex/queries';
import { Body, Button, Chip, EmptyState, Micro, ScrollableNav } from '@/ui/components';
import { FilterActiveBadge } from '@/ui/components/sheets/FilterActiveBadge';
import { Screen } from '@/ui/layout';
import { useTheme } from '@/ui/theme';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, SectionList, StyleSheet, View } from 'react-native';
import {
  EMPTY_FILTERS,
  FiltersSheet,
  FinanceTransactionEditorModal,
  FinanceTransactionRow,
  type FiltersSheetState,
} from '../components';
import type { FinanceTransactionFilter } from '../hooks';
import { useFinanceScope, useFinanceTransactions } from '../hooks';
import type { FinanceTransactionRowItem } from '../types/finance.types';

type FilterType = FinanceTransactionFilter;
type FlatTransaction = FinanceTransactionRowItem & { dayKey: string; label: string };
type FinanceTransactionSection = {
  title: string;
  data: FlatTransaction[];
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
  const { colors, themeName } = useTheme();
  const isModern = themeName === 'modern';
  const filterFadeColor = isModern ? colors.background : colors.card;
  const { isLoading, isLoadingMore, filter, setFilter, groupedTransactions, loadMore, hasMore, form } = useFinanceTransactions();
  const { getScopeQueryParams } = useFinanceScope();
  const scopeQueryParams = useMemo(() => getScopeQueryParams(), [getScopeQueryParams]);
  const hasTransactions = useCachedQuery((api as any)['finance/dashboard'].hasAnyTransactions, scopeQueryParams);
  const [isTransactionModalOpen, setIsTransactionModalOpen] = useState(false);
  const [isFiltersSheetOpen, setIsFiltersSheetOpen] = useState(false);
  // Filters sheet is UI-only at this stage; the active filter object is
  // held in state but the query wiring is a follow-up PR.
  const [filtersState, setFiltersState] = useState<FiltersSheetState>(EMPTY_FILTERS);
  const listRef = useRef<SectionList<FlatTransaction, FinanceTransactionSection>>(null);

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
      // Filters sheet is UI-only at this stage. The storeIds filter is
      // applied client-side (same pattern as the other advanced filters);
      // wiring it into the Convex query is a follow-up.
      const storeIds = filtersState.storeIds;
      const filteredGroups = storeIds.length === 0
        ? groupedTransactions
        : groupedTransactions
            .map((group) => ({
              ...group,
              items: group.items.filter((item) => item.tx.storeId && storeIds.includes(item.tx.storeId)),
            }))
            .filter((group) => group.items.length > 0);
      return filteredGroups.map((group) => ({
        title: group.label,
        data: group.items.map((item) => ({ ...item, dayKey: group.dayKey, label: group.label })),
      }));
    },
    [groupedTransactions, filtersState.storeIds],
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

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (filtersState.kind !== 'all') count += 1;
    if (filtersState.categoryIds.length > 0) count += 1;
    if (filtersState.accountId) count += 1;
    if (filtersState.storeIds.length > 0) count += 1;
    if (filtersState.dateFrom || filtersState.dateTo) count += 1;
    if (filtersState.amountMin || filtersState.amountMax) count += 1;
    return count;
  }, [filtersState]);

  const renderHeader = useCallback(
    () => {
      return (
        <View>
          <ScrollableNav
            contentStyle={styles.filterScrollContent}
            fadeColor={filterFadeColor}
            edgeOffset={0}
            edgeWidth={40}
            arrowSize={32}
            arrowOpacity={0.7}
          >
            {FILTERS.map((f) => (
              <FilterChip
                key={f}
                label={getFilterLabel(f)}
                active={filter === f}
                onPress={() => setFilter(f)}
              />
            ))}
            <Chip
              selected={activeFilterCount > 0}
              onPress={() => setIsFiltersSheetOpen(true)}
              style={styles.filterChip}
            >
              <FilterActiveBadge count={activeFilterCount} />
            </Chip>
          </ScrollableNav>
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
    [filter, setFilter, openNewTransaction, activeFilterCount, filterFadeColor],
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
    ({ item }: { item: FlatTransaction }) => {
      return (
        <View style={styles.txRow}>
          <FinanceTransactionRow
            {...item}
            onEdit={() => openTransactionForEdit(item)}
          />
        </View>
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
      <Screen scrollable={false} padded={false} safeAreaEdges={['left', 'right']} contentClassName="px-2">
          <SectionList
            ref={listRef}
            sections={sections}
            style={{ flex: 1 }}
            keyExtractor={(item) => String(item.tx.id)}
            renderSectionHeader={renderSectionHeader}
            renderItem={renderItem}
            ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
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

      <FiltersSheet
        visible={isFiltersSheetOpen}
        onClose={() => setIsFiltersSheetOpen(false)}
        filters={filtersState}
        onApply={setFiltersState}
        onClear={() => setFiltersState(EMPTY_FILTERS)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  contentContainer: {
    paddingBottom: 16,
  },
  filterScrollContent: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    gap: 10,
    marginBottom: 16,
  },
  filterChip: {
    paddingHorizontal: 8,
  },
  filterChipText: {
    fontWeight: '600',
  },
  actionsRow: {
    marginHorizontal: 8,
    marginBottom: 12,
    alignItems: 'flex-start',
  },
  dayHeader: {
    letterSpacing: 0.8,
    paddingHorizontal: 8,
    paddingVertical: 10,
  },
  txList: {
    marginHorizontal: 4,
    marginBottom: 4,
  },
  txRow: {
    marginHorizontal: 0,
  },
  emptyContainer: {
    paddingHorizontal: 8,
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
