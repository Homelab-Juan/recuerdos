import { useCachedQuery } from '@/hooks/useCachedQuery';
import { t } from '@/i18n';
import { api, type Id } from '@/lib/convex/queries';
import { Body, EmptyState, Micro } from '@/ui/components';
import { DataCard } from '@/ui/components/DataCard';
import React, { useCallback, useMemo, useState } from 'react';
import { SectionList, View } from 'react-native';

import { useFinanceScope, useStores, useTransactions, useVisibleAccounts } from '../../hooks';
import { useTransactionForm } from '../../hooks/useTransactionForm';
import type { FinanceTransactionDayGroup, FinanceTransactionRowItem } from '../../types/finance.types';
import { formatFinanceAmount, formatFinanceDayHeaderLabel } from '../../utils';
import { Sheet } from '@/ui/components/sheets/Sheet';
import { SheetSection } from '@/ui/components/sheets/SheetSection';
import { FinanceTransactionEditorModal } from './FinanceTransactionEditorModal';
import { FinanceTransactionRow } from './FinanceTransactionRow';

type CategoryTransactionsModalProps = {
  visible: boolean;
  onClose: () => void;
  categoryId?: Id<'finance_categories'>;
  categoryName: string;
  monthKey: string;
  kind?: string;
  accountType?: string;
};

export function CategoryTransactionsModal({ visible, onClose, categoryId, categoryName, monthKey, kind, accountType }: CategoryTransactionsModalProps) {
  const { getScopeQueryParams } = useFinanceScope();
  const scopeQueryParams = useMemo(() => getScopeQueryParams(), [getScopeQueryParams]);

  const { transactions, isLoading: txLoading } = useTransactions({ monthKey });
  const { accounts } = useVisibleAccounts();
  const categories: any[] = useCachedQuery((api as any)['finance/categories'].listCategories, scopeQueryParams);
  const recurringStatus: any = useCachedQuery(api["finance/recurring"].listRecurring, {
    ...scopeQueryParams,
    monthKey,
  });
  const isLoading = txLoading || categories === undefined || recurringStatus === undefined;

  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const accountList = useMemo(() => accounts.map((a) => ({ id: a.id, name: a.name })), [accounts]);

  const parentCategoriesForSelector = useMemo(() => {
    const cats: any[] = categories ?? [];
    const parentIds = new Set<string>();
    for (const c of cats) {
      if (c.parentIds) {
        for (const pid of parentIds) parentIds.add(pid);
      }
    }
    const parents = cats.filter((c: any) => parentIds.has(c.id) || !c.parentIds || c.parentIds.length === 0);
    const seen = new Set<string>();
    return parents.filter((p: any) => {
      if (seen.has(p.id)) return false;
      seen.add(p.id);
      return true;
    });
  }, [categories]);

  const groupId = scopeQueryParams.scope === 'group' ? scopeQueryParams.groupId : undefined;
  // Stores are loaded for future use (the transaction editor doesn't yet
  // expose a store picker in this branch); harmless to keep the query warm.
  useStores();
  const form = useTransactionForm(accountList, parentCategoriesForSelector, groupId);

  const accountTypeMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const acc of accounts) {
      map.set(acc.id, acc.type);
    }
    return map;
  }, [accounts]);

  const categoryMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const cat of (categories as any[] ?? [])) {
      map.set(cat.id, cat.name);
    }
    return map;
  }, [categories]);

  const categoryMapFull = useMemo(() => {
    const map = new Map<string, any>();
    for (const cat of (categories as any[] ?? [])) {
      map.set(cat.id, cat);
    }
    return map;
  }, [categories]);

  const isDescendantOf = useCallback((catId: string, ancestorId: string): boolean => {
    let current = categoryMapFull.get(catId);
    let depth = 0;
    while (current && depth < 10) {
      if (current.id === ancestorId) return true;
      if (!current.parentIds || current.parentIds.length === 0) return false;
      current = categoryMapFull.get(current.parentIds[0]);
      depth++;
    }
    return false;
  }, [categoryMapFull]);

  const pendingRecurring = useMemo(() => {
    if (!recurringStatus?.recurring) return [];
    const rows = recurringStatus.recurring as any[];
    return rows.filter((r: any) => {
      if (r.loanId) return false;
      if (kind && r.kind !== kind) return false;
      if (accountType && accountTypeMap) {
        const rAccountType = accountTypeMap.get(r.accountId);
        if (accountType === 'expense') {
          if (rAccountType !== 'checking' && rAccountType !== 'credit') return false;
        } else {
          if (rAccountType !== accountType) return false;
        }
      }
      if (categoryId) {
        const matchesCategory = r.categoryId === categoryId || isDescendantOf(r.categoryId, categoryId);
        if (!matchesCategory) return false;
      }
      const actual = r.actualAmount ?? 0;
      const expected = r.amount;
      return expected > actual;
    }).map((r: any) => ({
      recurringId: r.recurringId,
      name: r.name,
      amount: r.amount,
      actualAmount: r.actualAmount ?? 0,
      dayOfMonth: r.dayOfMonth,
      frequency: r.frequency,
      dayOfWeek: r.dayOfWeek,
      daysOfMonth: r.daysOfMonth,
      interval: r.interval,
      monthOfYear: r.monthOfYear,
      kind: r.kind,
    }));
  }, [categoryId, recurringStatus, kind, accountType, accountTypeMap, isDescendantOf]);

  const descendantIds = useMemo(() => {
    const ids = new Set<string>();
    if (!categoryId) return ids;
    ids.add(categoryId);
    const cats: any[] = categories ?? [];
    const stack = [categoryId];
    while (stack.length > 0) {
      const parentId = stack.pop()!;
      for (const c of cats) {
        if (c.parentIds && c.parentIds.includes(parentId) && !ids.has(c.id)) {
          ids.add(c.id);
          stack.push(c.id);
        }
      }
    }
    return ids;
  }, [categoryId, categories]);

  const groupedTransactions = useMemo<FinanceTransactionDayGroup[]>(() => {
    const groups = new Map<string, FinanceTransactionRowItem[]>();
    for (const tx of (transactions as any[] ?? [])) {
      if (kind && tx.kind !== kind) continue;
      if (categoryId && !descendantIds.has(tx.categoryId)) continue;
      if (accountType && accountTypeMap) {
        const txAccountType = accountTypeMap.get(tx.accountId);
        if (!txAccountType) continue;
        if (accountType === 'expense') {
          if (txAccountType !== 'checking' && txAccountType !== 'credit') continue;
        } else {
          if (txAccountType !== accountType) continue;
        }
      }
      const name = categoryMap.get(tx.categoryId ?? '') ?? (tx.kind === 'initial_balance' ? t('finance.kind_initial_balance') : tx.kind);
      const accountName = accountList.find((a) => a.id === tx.accountId)?.name ?? '';
      const existing = groups.get(tx.dayKey) ?? [];
      groups.set(tx.dayKey, [
        ...existing,
        { tx, categoryName: name, accountName, detail: name },
      ]);
    }

    return Array.from(groups.entries())
      .sort(([left], [right]) => right.localeCompare(left))
      .map(([dayKey, items]) => ({
        dayKey,
        label: formatFinanceDayHeaderLabel(dayKey),
        items,
      }));
  }, [categoryMap, transactions, descendantIds, kind, accountType, accountTypeMap]);

  const openTransactionForEdit = useCallback(
    (transaction: FinanceTransactionRowItem) => {
      form.setEditingTransaction(transaction);
      setIsEditorOpen(true);
    },
    [form],
  );

  const closeEditor = useCallback(() => {
    form.resetForm();
    setIsEditorOpen(false);
  }, [form]);

  return (
    <>
      <Sheet
        visible={visible}
        onClose={onClose}
        mode="list"
        title={categoryName}
        // The body is a SectionList, so the internal ScrollView is disabled
        // to avoid the double-scroll + keyboard issue. The body container
        // uses flex: 1 so the list fills the available sheet space.
        scrollable={false}
        maxBodyHeight={480}
      >
        {isLoading ? (
          <View style={{ alignItems: 'center', justifyContent: 'center', paddingVertical: 32 }}>
            <Body>{t('common.loading')}</Body>
          </View>
        ) : pendingRecurring.length === 0 && groupedTransactions.length === 0 ? (
          <EmptyState title={t('finance.no_transactions')} />
        ) : (
          <SectionList
            sections={groupedTransactions.map((g) => ({
              title: g.label,
              data: g.items,
            }))}
            keyExtractor={(item) => String(item.tx.id)}
            style={{ flex: 1 }}
            contentContainerStyle={{ paddingBottom: 12 }}
            showsVerticalScrollIndicator={false}
            renderSectionHeader={({ section }) => (
              <Micro color="subtext" style={{ letterSpacing: 1, paddingHorizontal: 4, paddingVertical: 8 }}>
                {section.title}
              </Micro>
            )}
            renderItem={({ item }) => (
              <FinanceTransactionRow
                {...item}
                onEdit={() => openTransactionForEdit(item)}
              />
            )}
            ListHeaderComponent={
              pendingRecurring.length > 0 ? (
                <SheetSection label={t('finance.budget_pending')}>
                  {pendingRecurring.map((item) => (
                    <PendingRecurringRow key={item.recurringId} item={item} />
                  ))}
                </SheetSection>
              ) : null
            }
          />
        )}
      </Sheet>

      <FinanceTransactionEditorModal
        visible={isEditorOpen}
        onClose={closeEditor}
        form={form}
      />
    </>
  );
}

function PendingRecurringRow({ item }: { item: { recurringId: string; name: string; amount: number; actualAmount: number; dayOfMonth: number; frequency?: string; dayOfWeek?: number; daysOfMonth?: number[]; interval?: number; monthOfYear?: number; kind: string } }) {
  const isIncome = item.kind === 'income';
  const pendingAmount = item.amount - item.actualAmount;

  const freq = item.frequency ?? 'monthly';
  let freqLabel = t('finance.frequency_monthly');
  if (freq === 'daily') freqLabel = t('finance.frequency_daily');
  else if (freq === 'weekly') freqLabel = t('finance.frequency_weekly');
  else if (freq === 'semiMonthly') freqLabel = t('finance.frequency_semiMonthly');
  else if (freq === 'intervalMonths') freqLabel = t('finance.every_n_months').replace('N', String(item.interval ?? 2));
  else if (freq === 'yearly') freqLabel = t('finance.frequency_yearly');
  else if (freq === 'intervalYears') freqLabel = t('finance.every_n_years').replace('N', String(item.interval ?? 2));

  return (
    <DataCard
      density="compact"
      title={item.name}
      subtitle={freqLabel}
      headerValue={{
        value: `${isIncome ? '+' : '-'}${formatFinanceAmount(pendingAmount)}`,
        valueColor: isIncome ? 'success' : 'danger',
      }}
      style={{ opacity: 0.7 }}
      accessibilityLabel={item.name}
    />
  );
}
