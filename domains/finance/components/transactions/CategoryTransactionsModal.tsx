import { useCachedQuery } from '@/hooks/useCachedQuery';
import { t } from '@/i18n';
import { api, type Id } from '@/lib/convex/queries';
import { Body, EmptyState, Micro, SharedEditorModal, ThemedCard } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import React, { useCallback, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';

import { useFinanceScope, useTransactions, useVisibleAccounts } from '../../hooks';
import { useTransactionForm } from '../../hooks/useTransactionForm';
import type { FinanceTransactionDayGroup, FinanceTransactionRowItem } from '../../types/finance.types';
import { formatFinanceDayHeaderLabel, formatFinanceMonthLabel } from '../../utils';
import { FinanceTransactionEditorModal } from './FinanceTransactionEditorModal';
import { FinanceTransactionRow } from './FinanceTransactionRow';

function toMonthKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

type CategoryTransactionsModalProps = {
  visible: boolean;
  onClose: () => void;
  categoryId: Id<'finance_categories'>;
  categoryName: string;
  monthKey: string;
};

export function CategoryTransactionsModal({ visible, onClose, categoryId, categoryName, monthKey: initialMonthKey }: CategoryTransactionsModalProps) {
  const { colors } = useTheme();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const { getScopeQueryParams } = useFinanceScope();
  const scopeQueryParams = useMemo(() => getScopeQueryParams(), [getScopeQueryParams]);

  const [selectedMonthKey, setSelectedMonthKey] = useState(initialMonthKey);

  const { transactions, isLoading: txLoading } = useTransactions({ monthKey: selectedMonthKey, categoryId });
  const { accounts } = useVisibleAccounts();
  const categories: any[] = useCachedQuery((api as any)['finance/categories'].listCategories, scopeQueryParams);
  const isLoading = txLoading || categories === undefined;

  const monthLabel = useMemo(() => formatFinanceMonthLabel(selectedMonthKey, 'long'), [selectedMonthKey]);

  const goToPrevMonth = useCallback(() => {
    const [y, m] = selectedMonthKey.split('-').map(Number);
    const d = new Date(y, m - 2, 1);
    setSelectedMonthKey(toMonthKey(d));
  }, [selectedMonthKey]);

  const goToNextMonth = useCallback(() => {
    const [y, m] = selectedMonthKey.split('-').map(Number);
    const d = new Date(y, m, 1);
    setSelectedMonthKey(toMonthKey(d));
  }, [selectedMonthKey]);

  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const accountList = useMemo(() => accounts.map((a) => ({ id: a.id, name: a.name })), [accounts]);

  const parentCategoriesForSelector = useMemo(() => {
    const cats: any[] = categories ?? [];
    const parentIds = new Set<string>();
    for (const c of cats) {
      if (c.parentId) parentIds.add(c.parentId);
    }
    const parents = cats.filter((c: any) => parentIds.has(c.id) || !c.parentId);
    const seen = new Set<string>();
    return parents.filter((p: any) => {
      if (seen.has(p.id)) return false;
      seen.add(p.id);
      return true;
    });
  }, [categories]);

  const groupId = scopeQueryParams.scope === 'group' ? scopeQueryParams.groupId : undefined;
  const form = useTransactionForm(accountList, parentCategoriesForSelector, groupId);

  const categoryMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const cat of (categories as any[] ?? [])) {
      map.set(cat.id, cat.name);
    }
    return map;
  }, [categories]);

  const groupedTransactions = useMemo<FinanceTransactionDayGroup[]>(() => {
    const groups = new Map<string, FinanceTransactionRowItem[]>();
    for (const tx of (transactions as any[] ?? [])) {
      const name = categoryMap.get(tx.categoryId) ?? (tx.kind === 'initial_balance' ? t('finance.kind_initial_balance') : tx.kind);
      const existing = groups.get(tx.dayKey) ?? [];
      groups.set(tx.dayKey, [
        ...existing,
        { tx, categoryName: name, detail: name },
      ]);
    }

    return Array.from(groups.entries())
      .sort(([left], [right]) => right.localeCompare(left))
      .map(([dayKey, items]) => ({
        dayKey,
        label: formatFinanceDayHeaderLabel(dayKey),
        items,
      }));
  }, [categoryMap, transactions]);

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

  const horizontalPadding = Math.max(12, Math.min(24, Math.round(windowWidth * 0.05)));
  const sheetWidth = Math.min(620, Math.max(340, windowWidth - horizontalPadding * 2));
  const sheetMaxHeight = Math.max(420, windowHeight - 24);

  return (
    <>
      <SharedEditorModal
        visible={visible}
        title={categoryName}
        onClose={onClose}
        width={sheetWidth}
        maxHeight={sheetMaxHeight}
        horizontalPadding={horizontalPadding}
        bodyContentContainerStyle={{ gap: 4 }}
      >
        <View style={[styles.monthPicker, { borderColor: colors.border, backgroundColor: colors.card }]}>
          <Pressable onPress={goToPrevMonth} style={styles.arrowButton}>
            <Body color="subtext" style={styles.arrowText}>{'\u00AB'}</Body>
          </Pressable>
          <Body style={styles.monthLabel}>{monthLabel}</Body>
          <Pressable onPress={goToNextMonth} style={styles.arrowButton}>
            <Body color="subtext" style={styles.arrowText}>{'\u00BB'}</Body>
          </Pressable>
        </View>

        {isLoading ? (
          <View style={styles.centered}>
            <Body>{t('common.loading')}</Body>
          </View>
        ) : groupedTransactions.length === 0 ? (
          <EmptyState title={t('finance.no_transactions')} />
        ) : (
          <ScrollView
            style={styles.scrollView}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
          >
            {groupedTransactions.map((group) => (
              <View key={group.dayKey}>
                <Micro color="subtext" style={styles.dayHeader}>
                  {group.label}
                </Micro>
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
          </ScrollView>
        )}
      </SharedEditorModal>

      <FinanceTransactionEditorModal
        visible={isEditorOpen}
        onClose={closeEditor}
        form={form}
      />
    </>
  );
}

const styles = StyleSheet.create({
  monthPicker: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    paddingVertical: 6,
    paddingHorizontal: 4,
    borderRadius: 20,
    borderWidth: 1,
    marginBottom: 8,
  },
  arrowButton: {
    padding: 6,
  },
  arrowText: {
    fontWeight: '700',
  },
  monthLabel: {
    fontWeight: '700',
    paddingHorizontal: 8,
  },
  centered: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 32,
  },
  scrollView: {
    maxHeight: 480,
  },
  scrollContent: {
    gap: 8,
    paddingBottom: 16,
  },
  dayHeader: {
    letterSpacing: 1,
    paddingHorizontal: 4,
    paddingVertical: 4,
  },
  txList: {
    overflow: 'hidden',
  },
});
