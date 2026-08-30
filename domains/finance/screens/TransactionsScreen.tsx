import { t } from '@/i18n';
import type { Id } from '@/lib/convex/queries';
import { Body, Caption, Chip, EmptyState, Micro, ScreenSkeleton } from '@/shared/ui/components';
import { FilterActiveBadge } from '@/shared/ui/components/sheets/FilterActiveBadge';
import { Screen } from '@/shared/ui/layout';
import { useCallback, useEffect, useMemo, useRef, useState, forwardRef, useImperativeHandle } from 'react';
import { ActivityIndicator, SectionList, StyleSheet, View } from 'react-native';
import {
  CycleBoundarySeparator,
  EMPTY_FILTERS,
  ExpandableSplitRow,
  FiltersSheet,
  FinanceTransactionEditorModal,
  TransactionsUpcomingSection,
  TransactionsManualSection,
  SplitTransactionSheet,
  SplitTransactionConflictModal,
  type FiltersSheetState,
  type UpcomingRecurringEntry,
  type ManualRecurringEntry,
} from '../components';
import type { FinanceTransactionFilter } from '../hooks';
import { useFinanceScope, useFinanceTransactions, useTransactionsScreenData } from '../hooks';
import type { FinanceTransactionRowItem } from '../types/finance.types';
import { markPerformanceOnce } from '@/lib/performance/diagnostics';

type FilterType = FinanceTransactionFilter;
type FlatTransaction = FinanceTransactionRowItem & { dayKey: string; label: string };
type FinanceTransactionSection = {
  title: string;
  dayKey: string;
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

type SplitParentSnapshot =
  | {
      mode: 'edit';
      id: Id<'finance_transactions'>;
      name?: string;
      amount: number;
      accountName: string;
      dayKey: string;
      kind: 'expense' | 'income';
    }
  | {
      mode: 'create';
      name?: string;
      amount: number;
      accountName?: string;
      accountId?: Id<'finance_accounts'>;
      dayKey: string;
      kind: 'expense' | 'income';
    };

export type TransactionsScreenHandle = {
  openNewTransaction: () => void;
};

export const TransactionsScreen = forwardRef<TransactionsScreenHandle>(function TransactionsScreen(_props, ref) {
  const readyMarked = useRef(false);
  const {
    isLoading,
    isLoadingMore,
    filter,
    setFilter,
    groupedTransactions,
    loadMore,
    hasMore,
    form,
    accounts,
    accountMap,
    categoryTreeForSelector,
    cycleEndDayMap,
    shiftCycleBoundary,
  } = useFinanceTransactions();
  const { scope, setScope } = useFinanceScope();
  const { hasTransactions, upcomingRecurring, manualRecurring } = useTransactionsScreenData();
  useEffect(() => {
    if (
      !readyMarked.current &&
      !isLoading &&
      hasTransactions !== undefined &&
      upcomingRecurring !== undefined &&
      manualRecurring !== undefined
    ) {
      readyMarked.current = true;
      markPerformanceOnce('finance.transactions-ready');
    }
  }, [hasTransactions, isLoading, upcomingRecurring, manualRecurring]);
  const [isTransactionModalOpen, setIsTransactionModalOpen] = useState(false);
  const [isFiltersSheetOpen, setIsFiltersSheetOpen] = useState(false);
  const [filtersState, setFiltersState] = useState<FiltersSheetState>(EMPTY_FILTERS);

  // The split editor's parent snapshot. Non-null while the split
  // sheet is open. The editor's onSplit callback builds this from
  // the form values and the freshly-saved (or existing) transaction
  // id.
  const categoryMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const cat of categoryTreeForSelector) {
      map.set(cat.id, cat.name);
    }
    return map;
  }, [categoryTreeForSelector]);

  const [splitParent, setSplitParent] = useState<SplitParentSnapshot | null>(null);
  const [conflictOpen, setConflictOpen] = useState(false);
  const [isShiftingBoundary, setIsShiftingBoundary] = useState(false);
  const listRef = useRef<SectionList<FlatTransaction, FinanceTransactionSection>>(null);

  const openNewTransaction = useCallback(() => {
    form.resetForm();
    setIsTransactionModalOpen(true);
  }, [form]);

  useImperativeHandle(ref, () => ({ openNewTransaction }), [openNewTransaction]);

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

  const handleCreateFromManual = useCallback(
    (item: ManualRecurringEntry) => {
      form.resetForm();
      form.setAmountText(String(item.amount));
      form.setCategoryId(item.categoryId as any);
      form.setAccountId(item.accountId as any);
      form.setKind(item.kind as 'income' | 'expense' | 'transfer' | 'initial_balance');
      form.setName(item.name);
      form.setRecurringId(item.recurringId as any);
      if (item.loanId) form.setLoanId(item.loanId as any);
      setIsTransactionModalOpen(true);
    },
    [form],
  );

  const handleOpenSplit = useCallback(
    (
      params:
        | { kind: 'existing'; transactionId: Id<'finance_transactions'>; snapshot: { name: string; amountText: string; accountId: Id<'finance_accounts'> | undefined; dayKey: string; kind: string } }
        | { kind: 'new'; snapshot: { name: string; amountText: string; accountId: Id<'finance_accounts'> | undefined; dayKey: string; kind: string } },
    ) => {
      const snapshot = params.snapshot;
      const amount = Number.parseFloat(snapshot.amountText.replace(',', '.')) || 0;
      const kind: 'expense' | 'income' = snapshot.kind === 'income' ? 'income' : 'expense';
      if (params.kind === 'existing') {
        const accountName = accountMap.get(String(snapshot.accountId)) ?? '';
        setSplitParent({
          mode: 'edit',
          id: params.transactionId,
          ...(snapshot.name.trim() ? { name: snapshot.name } : {}),
          amount,
          accountName,
          dayKey: snapshot.dayKey,
          kind,
        });
      } else {
        const accountName = snapshot.accountId ? (accountMap.get(String(snapshot.accountId)) ?? '') : '';
        setSplitParent({
          mode: 'create',
          ...(snapshot.name.trim() ? { name: snapshot.name } : {}),
          amount,
          ...(snapshot.accountId ? { accountId: snapshot.accountId, accountName } : {}),
          dayKey: snapshot.dayKey,
          kind,
        });
      }
      setIsTransactionModalOpen(false);
    },
    [accountMap],
  );

  const handleOpenSplitFromRow = useCallback(
    (item: FinanceTransactionRowItem) => {
      const accountName = accountMap.get(String(item.tx.accountId)) ?? '';
      setSplitParent({
        mode: 'edit',
        id: item.tx.id,
        ...(item.tx.name?.trim() ? { name: item.tx.name } : {}),
        amount: item.tx.amount,
        accountName,
        dayKey: item.tx.dayKey,
        kind: item.tx.kind === 'income' ? 'income' : 'expense',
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

      const transactionSections = filteredGroups.map((group) => ({
        title: group.label,
        dayKey: group.dayKey,
        data: group.items.map((item) => ({ ...item, dayKey: group.dayKey, label: group.label })),
      }));

      if (transactionSections.length === 0) return [];

      const visibleDayKeys = new Set(transactionSections.map((section) => section.dayKey));
      const newestDayKey = transactionSections[0]?.dayKey ?? '';
      const oldestDayKey = transactionSections[transactionSections.length - 1]?.dayKey ?? '';
      const boundarySections = [...cycleEndDayMap.keys()]
        .filter((dayKey) =>
          dayKey >= oldestDayKey &&
          dayKey <= newestDayKey &&
          !visibleDayKeys.has(dayKey),
        )
        .map((dayKey) => ({ title: '', dayKey, data: [] }));

      // Boundaries are timeline markers, not transaction sections. Keep
      // them visible even when the cutoff date has no transaction, such as
      // when a payment is dated on the later payment-execution day.
      return [...transactionSections, ...boundarySections].sort((a, b) =>
        b.dayKey.localeCompare(a.dayKey),
      );
    },
    [cycleEndDayMap, groupedTransactions, filtersState],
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

  const manualEntries = useMemo(
    () => manualRecurring ?? [],
    [manualRecurring],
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
          <TransactionsManualSection
            entries={manualEntries}
            accountNameMap={accountMap}
            categoryNameMap={categoryMap}
            onCreateFromManual={handleCreateFromManual}
          />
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
      manualEntries, upcomingEntries, accountMap, categoryMap,
      handleCreateFromManual, handleCreateFromRecurring,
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
        await shiftCycleBoundary({ cycleId, deltaDays });
      } finally {
        setIsShiftingBoundary(false);
      }
    },
    [shiftCycleBoundary],
  );

  const renderSectionHeader = useCallback(
    ({ section }: { section: FinanceTransactionSection }) => {
      const boundariesAtDay = cycleEndDayMap.get(section.dayKey);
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
          {section.data.length > 0 ? (
            <Caption color="subtext" style={styles.dayHeader}>
              {section.title}
            </Caption>
          ) : null}
        </View>
      );
    },
    [cycleEndDayMap, handleShiftBoundary, isShiftingBoundary],
  );

  const renderItem = useCallback(
    ({ item }: { item: FlatTransaction }) => {
      return (
        <View style={styles.txRow}>
          <ExpandableSplitRow
            item={item}
            onEdit={openTransactionForEdit}
            onOpenSplit={handleOpenSplitFromRow}
            categoryMap={categoryMap}
          />
        </View>
      );
    },
    [openTransactionForEdit, handleOpenSplitFromRow, categoryMap],
  );

  if (isLoading) {
    return <ScreenSkeleton rows={5} />;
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
          accounts={accounts?.map((a: any) => ({ id: a.id as Id<'finance_accounts'>, name: a.name, currentBalance: a.currentBalance }))}
          onConflict={() => setConflictOpen(true)}
          onSaved={closeSplitSheet}
        />
      ) : null}

      <SplitTransactionConflictModal
        visible={conflictOpen}
        onReload={() => setConflictOpen(false)}
        onKeepEditing={() => setConflictOpen(false)}
      />
    </>
  );
});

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
