import { t } from '@/i18n';
import type { Id } from '@/lib/convex/queries';
import { Body, Caption, Chip, EmptyState, FloatingActionButton, Micro } from '@/shared/ui/components';
import { FilterActiveBadge } from '@/shared/ui/components/sheets/FilterActiveBadge';
import { Screen } from '@/shared/ui/layout';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, SectionList, StyleSheet, View } from 'react-native';
import {
  CycleBoundarySeparator,
  EMPTY_FILTERS,
  FiltersSheet,
  FinanceTransactionEditorModal,
  FinanceTransactionRow,
  TransactionsUpcomingSection,
  SplitTransactionSheet,
  SplitTransactionConflictModal,
  type FiltersSheetState,
  type UpcomingRecurringEntry,
} from '../components';
import type { FinanceTransactionFilter } from '../hooks';
import { useFinanceScope, useFinanceTransactions, useTransactionsScreenData } from '../hooks';
import type { FinanceTransactionRowItem } from '../types/finance.types';

type FilterType = FinanceTransactionFilter;
type FlatTransaction = FinanceTransactionRowItem & { dayKey: string; label: string };
type FinanceTransactionSection = {
  title: string;
  data: FlatTransaction[];
};
const SCOPES: readonly ('personal' | 'all')[] = ['personal', 'all'];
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

// Snapshot of the parent transaction that the split editor opens
// against. Built from the form values at the moment the user opens
// the split flow (either from the editor body button for an existing
// transaction, or from the editor's "Save and split" for a new one).
type SplitParentSnapshot = {
  id: Id<'finance_transactions'>;
  name?: string;
  amount: number;
  accountName: string;
  dayKey: string;
  kind: 'expense' | 'income';
};

export function TransactionsScreen() {
  const {
    isLoading,
    isLoadingMore,
    filter,
    setFilter,
    groupedTransactions,
    loadMore,
    hasMore,
    form,
    accountMap,
    categoryTreeForSelector,
    cycleEndDayMap,
    shiftCycleBoundary,
  } = useFinanceTransactions();
  const { scope, setScope } = useFinanceScope();
  const { hasTransactions, upcomingRecurring } = useTransactionsScreenData();
  const [isTransactionModalOpen, setIsTransactionModalOpen] = useState(false);
  const [isFiltersSheetOpen, setIsFiltersSheetOpen] = useState(false);
  const [filtersState, setFiltersState] = useState<FiltersSheetState>(EMPTY_FILTERS);

  // The split editor's parent snapshot. Non-null while the split
  // sheet is open. The editor's onSplit callback builds this from
  // the form values and the freshly-saved (or existing) transaction
  // id.
  const [splitParent, setSplitParent] = useState<SplitParentSnapshot | null>(null);
  const [conflictOpen, setConflictOpen] = useState(false);
  const [isShiftingBoundary, setIsShiftingBoundary] = useState(false);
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

  const handleCreateFromRecurring = useCallback(
    (item: UpcomingRecurringEntry) => {
      form.resetForm();
      form.setAmountText(String(item.amount));
      form.setCategoryId(item.categoryId as any);
      form.setAccountId(item.accountId as any);
      form.setKind(item.kind as 'income' | 'expense' | 'transfer' | 'initial_balance');
      form.setName(item.name);
      form.setDayKey(item.nextDayKey);
      form.setRecurringId(item.recurringId as any);
      if (item.loanId) form.setLoanId(item.loanId as any);
      setIsTransactionModalOpen(true);
    },
    [form],
  );

  // Build a SplitParentSnapshot from the editor's snapshot. The
  // editor passes us the just-confirmed form values via the second
  // arg of `onSplit`. For existing transactions these come from the
  // row the user tapped; for new ones they come from the form the
  // user just submitted.
  const handleOpenSplit = useCallback(
    (
      id: Id<'finance_transactions'>,
      snapshot: {
        name: string;
        amountText: string;
        accountId: Id<'finance_accounts'> | undefined;
        dayKey: string;
        kind: 'income' | 'expense' | 'transfer' | 'initial_balance';
      },
    ) => {
      const amount = Number.parseFloat(snapshot.amountText.replace(',', '.')) || 0;
      const accountName = accountMap.get(String(snapshot.accountId)) ?? '';
      const kind: 'expense' | 'income' = snapshot.kind === 'income' ? 'income' : 'expense';
      setSplitParent({
        id,
        ...(snapshot.name.trim() ? { name: snapshot.name } : {}),
        amount,
        accountName,
        dayKey: snapshot.dayKey,
        kind,
      });
      setIsTransactionModalOpen(false);
    },
    [accountMap],
  );

  const closeSplitSheet = useCallback(() => {
    setSplitParent(null);
    setConflictOpen(false);
  }, []);

  const sections = useMemo<FinanceTransactionSection[]>(
    () => {
      const { categoryIds, accountId, storeIds, dateFrom, dateTo, amountMin, amountMax } = filtersState;
      const hasCategory = categoryIds.length > 0;
      const hasAccount = !!accountId;
      const hasStore = storeIds.length > 0;
      const hasDate = !!dateFrom || !!dateTo;
      const hasAmount = !!amountMin || !!amountMax;

      const passesFilters = (item: FinanceTransactionRowItem) => {
        const tx = item.tx;
        if (hasCategory && !categoryIds.includes(tx.categoryId ?? '' as any)) return false;
        if (hasAccount && tx.accountId !== accountId && tx.toAccountId !== accountId) return false;
        if (hasStore && !(tx.storeId && storeIds.includes(tx.storeId))) return false;
        if (hasDate) {
          if (dateFrom && tx.dayKey < dateFrom) return false;
          if (dateTo && tx.dayKey > dateTo) return false;
        }
        if (hasAmount) {
          if (amountMin && tx.amount < Number(amountMin)) return false;
          if (amountMax && tx.amount > Number(amountMax)) return false;
        }
        return true;
      };

      const filteredGroups = groupedTransactions
        .map((group) => ({
          ...group,
          items: group.items.filter(passesFilters),
        }))
        .filter((group) => group.items.length > 0);

      return filteredGroups.map((group) => ({
        title: group.label,
        data: group.items.map((item) => ({ ...item, dayKey: group.dayKey, label: group.label })),
      }));
    },
    [groupedTransactions, filtersState],
  );

  useEffect(() => {
    listRef.current?.scrollToLocation({ sectionIndex: 0, itemIndex: 0, viewPosition: 0, animated: false });
  }, [filter]);

  const handleEndReached = useCallback(() => {
    if (hasMore && !isLoadingMore) {
      loadMore();
    }
  }, [hasMore, isLoadingMore, loadMore]);

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (filtersState.categoryIds.length > 0) count += 1;
    if (filtersState.accountId) count += 1;
    if (filtersState.storeIds.length > 0) count += 1;
    if (filtersState.dateFrom || filtersState.dateTo) count += 1;
    if (filtersState.amountMin || filtersState.amountMax) count += 1;
    return count;
  }, [filtersState]);

  const upcomingEntries = useMemo(
    () => upcomingRecurring ?? [],
    [upcomingRecurring],
  );

  const renderHeader = useCallback(
    () => {
      return (
        <View>
          <View style={styles.scopeWrap}>
            {SCOPES.map((s) => (
              <FilterChip
                key={s}
                label={t(`finance.scope_${s}`)}
                active={scope === s}
                onPress={() => setScope(s)}
              />
            ))}
          </View>
          <View style={styles.filterWrap}>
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
          </View>
          <TransactionsUpcomingSection
            entries={upcomingEntries}
            accountNameMap={accountMap}
            onCreateFromRecurring={handleCreateFromRecurring}
          />

        </View>
      );
    },
    [
      filter, setFilter, scope, setScope, openNewTransaction, activeFilterCount,
      upcomingEntries, accountMap, handleCreateFromRecurring,
    ],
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

  const handleShiftBoundary = useCallback(
    async (cycleId: string, deltaDays: 1 | -1) => {
      setIsShiftingBoundary(true);
      try {
        await shiftCycleBoundary({ cycleId: cycleId as any, deltaDays });
      } finally {
        setIsShiftingBoundary(false);
      }
    },
    [shiftCycleBoundary],
  );

  const renderSectionHeader = useCallback(
    ({ section }: { section: FinanceTransactionSection }) => {
      const dayKey = section.data[0]?.dayKey;
      const boundariesAtDay = dayKey ? cycleEndDayMap.get(dayKey) : undefined;
      return (
        <View>
          {boundariesAtDay?.map((b) => (
            <CycleBoundarySeparator
              key={b.cycleId}
              boundary={b}
              onShift={handleShiftBoundary}
              isShifting={isShiftingBoundary}
            />
          ))}
          <Caption color="subtext" style={styles.dayHeader}>
            {section.title}
          </Caption>
        </View>
      );
    },
    [cycleEndDayMap, handleShiftBoundary, isShiftingBoundary],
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
        onSplit={handleOpenSplit}
      />

      <FiltersSheet
        visible={isFiltersSheetOpen}
        onClose={() => setIsFiltersSheetOpen(false)}
        filters={filtersState}
        onApply={setFiltersState}
        onClear={() => setFiltersState(EMPTY_FILTERS)}
      />

      {splitParent ? (
        <SplitTransactionSheet
          visible={true}
          onClose={closeSplitSheet}
          parent={splitParent}
          parentCategories={categoryTreeForSelector}
          onConflict={() => setConflictOpen(true)}
          onSaved={closeSplitSheet}
        />
      ) : null}

      <SplitTransactionConflictModal
        visible={conflictOpen}
        onReload={() => setConflictOpen(false)}
        onKeepEditing={() => setConflictOpen(false)}
      />

      <FloatingActionButton onPress={openNewTransaction} />
    </>
  );
}

const styles = StyleSheet.create({
  contentContainer: {
    paddingBottom: 16,
  },
  scopeWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 8,
    marginTop: 8,
    paddingHorizontal: 8,
  },
  filterWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 10,
    marginBottom: 16,
    paddingHorizontal: 8,
  },
  filterChip: {
    paddingHorizontal: 8,
  },
  filterChipText: {
    fontWeight: '600',
  },
  dayHeader: {
    letterSpacing: 0.8,
    paddingHorizontal: 8,
    paddingVertical: 10,
    fontSize: 16,
    fontWeight: '700',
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
