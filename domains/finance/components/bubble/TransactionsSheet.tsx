// ── Transactions sheet (bubble redesign) ───────────────────────────────────
//
// Center-modal sheet for the redesigned budget bubble view. Reached
// via leaf-tap (single category) or center-tap (aggregate over the
// full subtree, with rows tagged by source subcategory).
//
// Matches `CategoryTransactionsModal`'s positioning and sizing
// conventions (`Sheet` with `mode="list"`, `scrollable={false}`,
// `maxBodyHeight={480}`) per Q6. The body adds a small progress bar
// and a swatch in the header slot, both new visual elements
// compared to `CategoryTransactionsModal`; the rest of the body
// (SectionList + SheetSection for pending) is shared.
//
// The popup is the SAME component for both cases (leaf and
// aggregate) per the spec. The aggregate case widens the category
// filter to all descendants and tags each row with the source
// subcategory name in the subtitle.

import { t } from '@/i18n';
import { type Id } from '@/lib/convex/queries';
import {
    Body,
    Button,
    Caption,
    EmptyState,
    Micro,
} from '@/shared/ui/components';
import { DataCard } from '@/shared/ui/components/DataCard';
import { useResponsiveLayout, useWideLayout } from '@/shared/hooks/useResponsiveLayout';
import { Sheet } from '@/shared/ui/components/sheets/Sheet';
import { SheetSection } from '@/shared/ui/components/sheets/SheetSection';
import { useTheme } from '@/shared/ui/theme';
import { ChevronRight, Pencil, RotateCcw, Trash2 } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, SectionList, StyleSheet, View } from 'react-native';

import {
    useFinanceCategories,
    useRecurringStatus,
    useSplitTransactionsFor,
    useStores,
    useTransactions,
    useVisibleAccounts,
} from '../../hooks';
import { toMonthKey } from '../../hooks/useFinanceDashboard';
import { useTransactionForm } from '../../hooks/useTransactionForm';
import type {
    FinanceTransactionDayGroup,
    FinanceTransactionRowItem,
} from '../../types/finance.types';
import {
    flattenCategoryTree,
    formatFinanceAmount,
    formatFinanceDayHeaderLabel,
} from '../../utils';
import { FinanceTransactionEditorModal } from '../transactions/FinanceTransactionEditorModal';
import { FinanceTransactionRow } from '../transactions/FinanceTransactionRow';
import { sumFilteredRealized } from './filteredRealized';

export type TransactionsSheetProps = {
  visible: boolean;
  onClose: () => void;
  /**
   * The category to show transactions for. When `aggregate` is true,
   * the sheet includes the descendants of this category as well.
   */
  categoryId: Id<'finance_categories'>;
  categoryName: string;
  color: string;
  monthKey: string;
  realized: number;
  planned: number;
  /** When true, include descendants. Default false (leaf case). */
  aggregate?: boolean;
  /**
   * The pillar to filter the popup by. When set, the popup only
   * lists transactions and pending recurrings whose `kind` matches
   * this pillar — so a leaf-tapped category that has both income
   * and expense items (e.g. "alquiler" with a +50 income on
   * 06-13 and a -5 expense on 06-20) only shows items of the
   * matching pillar. The root center uses this to scope the
   * aggregate to a single pillar.
   */
  pillar?: 'income' | 'expense' | 'savings' | 'investment';
  /**
   * Explicit category-id set to list transactions for. When set,
   * overrides the per-`categoryId` descendant walk — used at the
   * root center where the "Ingresos" anchor is synthetic and the
   * popup should list every leaf of the active pillar (Nomina,
   * Alquiler, freelance, etc.) rather than the anchor's
   * (empty) descendants. The pending-recurring filter is also
   * widened to this set.
   */
  targetCategoryIds?: string[];
  /** Explicit transaction IDs for wealth allocation drill-through. */
  targetTransactionIds?: string[];
  /**
   * Called when the user taps the pencil icon in the header.
   * The parent is responsible for finding the budget rule for
   * this category and opening the edit modal. When not provided,
   * the pencil icon is not shown (e.g. for the synthetic
   * Ingresos aggregate).
   */
  onEditBudget?: () => void;
  /**
   * Called when the user taps the trash icon in the header.
   * Triggers the "delete for this month" flow: the recurring
   * rule is detonated into one_month rules so the past keeps
   * its historical budget while the from-month goes to 0.
   * When not provided, the trash icon is not shown. Not
   * shown for aggregate popups (the Ingresos aggregate has no
   * single rule to detach) or for categories without an
   * applicable fixed rule.
   */
  onDeleteForThisMonth?: () => void;
  /** Removes the current month's one-month override. */
  onRestoreForThisMonth?: () => void;
  /** Suppresses pending recurring display while an override is active. */
  hasMonthOverride?: boolean;
};

export function TransactionsSheet({
  visible,
  onClose,
  categoryId,
  categoryName,
  color,
  monthKey,
  realized,
  planned,
  aggregate,
  pillar,
  targetCategoryIds: effectiveTargetCategoryIds,
  targetTransactionIds,
  onEditBudget,
  onDeleteForThisMonth,
  onRestoreForThisMonth,
  hasMonthOverride = false,
}: TransactionsSheetProps) {
  // useTheme remainder: lucide icon color props take strings, not vars
  // (chevrons use colors.subtext); swatch backgroundColor is the dynamic
  // pillar/category data color prop (theme-stable by design, see theming.md
  // §5 Option D); progressColor is a data-state color whose over-budget
  // '#8a3a34' is intentionally identical across themes; the pending-row
  // pressed overlay is transient interaction feedback kept as-is.
  const { colors } = useTheme();

  // XA2 (proposal §7.6): desktop is a 640px list card; narrow viewports
  // render the compact planned/realized summary with
  // "Ver detalle completo" to expand the full list. Large-font mode
  // keeps the full list.
  const { singleColumn } = useResponsiveLayout();
  const wide = useWideLayout();
  const isDesktop = wide && !singleColumn;
  const isMobile = !wide && !singleColumn;
  const [showFull, setShowFull] = useState(false);
  const compactMobile = isMobile && !showFull;
  useEffect(() => {
    // Reset the expansion each time the sheet opens.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!visible) setShowFull(false);
  }, [visible]);

  const { transactions, isLoading: txLoading } = useTransactions({ monthKey });
  const { accounts } = useVisibleAccounts();

  // Expand split parent transactions into their child lines so that
  // each split line is visible under its own category. This mirrors
  // the budget engine's `expandSplits` pattern. The split-item read
  // lives in `useSplitTransactionsFor` (persistence belongs to hooks);
  // only the grouping — pure presentation shaping — stays here.
  const splitParentIds = useMemo(
    () => (transactions as any[]).filter((tx: any) => tx.isSplit === true).map((tx: any) => tx.id as string),
    [transactions],
  );
  const splitItems = useSplitTransactionsFor(splitParentIds);

  const expandedTransactions = useMemo(() => {
    const txs = transactions as any[];
    const itemsByParent = new Map<string, any[]>();
    for (const item of splitItems) {
      const tid = item.transactionId;
      if (!itemsByParent.has(tid)) itemsByParent.set(tid, []);
      itemsByParent.get(tid)!.push(item);
    }
    const expanded: any[] = [];
    for (const tx of txs) {
      if (tx.isSplit === true) continue;
      expanded.push(tx);
    }
    for (const parent of txs.filter((tx: any) => tx.isSplit === true)) {
      const children = itemsByParent.get(parent.id) ?? [];
      for (const child of children) {
        expanded.push({
          ...parent,
          id: `${parent.id}::${child.id}`,
          parentId: parent.id,
          splitItemId: child.id,
          amount: child.amount,
          categoryId: child.categoryId,
          isSplitChild: true,
          parentName: parent.name,
        });
      }
    }
    return expanded;
  }, [transactions, splitItems]);
  // Local-first categories (replaces the Convex category query).
  // Same shape: array of { id, name, parentIds, color, icon, userId, ... }.
  const { categories: localCategories, isLoading: catLoading } = useFinanceCategories();
  const categories: any[] = localCategories ?? [];
  // Local-first recurring status (replaces Convex listRecurring query).
  // Same shape: { recurring: [...] } with optional actualAmount per row.
  const recurringStatus = useRecurringStatus(monthKey);
  const recurringData = recurringStatus.recurring ? { recurring: recurringStatus.recurring } : undefined;
  const isLoading =
    txLoading || catLoading || recurringStatus.isLoading;

  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const accountList = useMemo(
     () => accounts.map((a) => ({ id: a.id, name: a.name, userId: a.userId, type: a.type, currentBalance: a.currentBalance })),
    [accounts],
  )

  const accountNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const acc of accounts) {
      map.set(acc.id, acc.name);
    }
    return map;
  }, [accounts]);

  const parentCategoriesForSelector = useMemo(
    () => flattenCategoryTree((categories ?? []) as any[]),
    [categories],
  );

  const { stores } = useStores();
  const storeList = useMemo(
    () => stores.map((s) => ({ id: s.id as unknown as Id<'finance_stores'>, name: s.name })),
    [stores],
  );
  const form = useTransactionForm(accountList, parentCategoriesForSelector, storeList);

  const currentMonthKey = toMonthKey(new Date());
  const isPastMonth = monthKey < currentMonthKey;

  const handleCreateFromRecurring = useCallback((item: typeof pendingRecurring[0]) => {
    form.resetForm();
    form.setAmountText(String(item.amount));
    form.setCategoryId(item.categoryId);
    form.setAccountId(item.accountId);
    form.setKind(item.kind as 'income' | 'expense' | 'transfer' | 'initial_balance');
    form.setName(item.name);

    const [year, month] = monthKey.split('-').map(Number);
    let day = item.dayOfMonth;
    if (day === 0) day = new Date(year, month, 0).getDate();
    form.setDayKey(`${monthKey}-${String(day).padStart(2, '0')}`);

    form.setRecurringId(item.recurringId as any);
    if (item.loanId) form.setLoanId(item.loanId as any);
    setIsEditorOpen(true);
  }, [form, monthKey]);

  const accountTypeMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const acc of accounts) {
      map.set(acc.id, acc.type);
    }
    return map;
  }, [accounts]);
  void accountTypeMap;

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
  void categoryMapFull;

  // Compute the category-id set to list transactions for. Three
  // modes, in order of precedence:
  //   1. Explicit `targetCategoryIds` prop — used at the root
  //      center where the "Ingresos" anchor is synthetic and the
  //      popup should list every leaf of the active pillar.
  //   2. Aggregate walk: descendants of `categoryId`. Used when
  //      a real category is the anchor (e.g. drilled into Casa,
  //      list Suministros + Mantenimiento).
  //   3. Single category (the leaf case).
  //
  // The result is stored in `targetCategoryIds` (a local
  // shadowing the optional prop), which is what the
  // `pendingRecurring` and `groupedTransactions` `useMemo`s
  // below consume.
  const targetCategoryIds = useMemo(() => {
    if (effectiveTargetCategoryIds && effectiveTargetCategoryIds.length > 0) {
      return new Set<string>(effectiveTargetCategoryIds);
    }
    const ids = new Set<string>([categoryId]);
    if (!aggregate) return ids;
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
  }, [categoryId, aggregate, categories, effectiveTargetCategoryIds, pillar]);

  const pendingRecurring = useMemo(() => {
    if (!recurringData?.recurring) return [];
    const rows = recurringData.recurring as any[];
    return rows.filter((r: any) => {
      // Loan-linked recurrings are INCLUDED — the auto-recurring
      // cron materializes the loan's installments as real
      // transactions, and the caller's `actualAmount > 0` filter
      // (when present) excludes the already-paid portion. This
      // matches the design rule "shared-account everything is
      // shared" — the loan's cuota should be visible in the popup
      // like any other recurring.
      //
      // For aggregate mode, any recurring targeting any descendant
      // category is included. For leaf mode, the recurring must
      // target the leaf category directly.
      if (aggregate) {
        if (!r.categoryId || !targetCategoryIds.has(r.categoryId)) return false;
      } else {
        if (r.categoryId !== categoryId) return false;
      }
      // Pillar filter: when set, only list recurrings whose
      // `kind` matches the requested pillar. (Used at the root
      // center to scope the aggregate to a single pillar, and
      // on leaf-tapped categories that have both income and
      // expense items to show only the matching side.)
      if (pillar && r.kind !== pillar) return false;
      if (hasMonthOverride) return false;
      // Match the engine's materializedByRecurring semantics: only
      // include recurrings with NO materialized transaction this
      // month. actualAmount > 0 means the cron or user already
      // created a transaction — budget variance (spending less
      // than budgeted) is not "pending."
      const actual = r.actualAmount ?? 0;
      if (actual > 0) return false;
      return (r.amount ?? 0) > 0;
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
      accountId: r.accountId,
      loanId: r.loanId,
      categoryId: r.categoryId,
    }));
  }, [categoryId, aggregate, targetCategoryIds, recurringData, pillar, hasMonthOverride]);

  const groupedTransactions = useMemo<FinanceTransactionDayGroup[]>(() => {
    const groups = new Map<string, FinanceTransactionRowItem[]>();
    for (const tx of (expandedTransactions as any[] ?? [])) {
      if (targetTransactionIds) {
        // Wealth drill-through: the explicit transaction ids are the
        // primary filter. Transfers carry no categoryId (cleared by
        // design) and their kind is always "transfer", so neither the
        // category nor the pillar filters apply to them.
        if (!targetTransactionIds.includes(String(tx.parentId ?? tx.id).split('::')[0])) continue;
      } else {
        if (!tx.categoryId) continue;
        if (!targetCategoryIds.has(tx.categoryId)) continue;
        // Pillar filter: when set, only list transactions whose
        // `kind` matches the requested pillar.
        if (pillar && tx.kind !== pillar && tx.kind !== 'initial_balance') {
          continue;
        }
      }
      const name =
        categoryMap.get(tx.categoryId ?? '') ??
        ({ income: t('finance.kind_income'), expense: t('finance.kind_expense'), transfer: t('finance.kind_transfer'), investment: t('finance.kind_investment'), initial_balance: t('finance.kind_initial_balance') } as Record<string, string>)[tx.kind] ?? tx.kind;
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
  }, [categoryMap, expandedTransactions, targetCategoryIds, targetTransactionIds, accountList, pillar]);

  // Header R must match the LIST contents. The engine's node R
  // is the SIGNED sum across ALL pillars for that node — fine
  // for the bubble's wave fill (where the magnitude is what
  // matters), but wrong for the popup header when the list is
  // pillar-scoped (e.g. the Alquiler leaf has +50 income and
  // -5 expense in the engine, but the popup filters to
  // expenses only and shows -10). Re-derive R from the
  // already-filtered rows, using the same `Math.abs(amount)`
  // + sign-from-`kind` convention as the engine so the
  // mixed-signed-corpus case (some txs stored with the amount
  // already negated) is handled consistently.
  const filteredRealized = useMemo(
    () => sumFilteredRealized(pendingRecurring, groupedTransactions),
    [pendingRecurring, groupedTransactions],
  );

  const openTransactionForEdit = useCallback(
    (transaction: FinanceTransactionRowItem) => {
      // For split children, open the parent transaction editor so the
      // full amount and split items are shown (not the child-only data).
      if (transaction.tx.isSplitChild && transaction.tx.parentId) {
        const parent = (transactions as any[]).find(
          (tx: any) => tx.id === transaction.tx.parentId,
        )
        if (parent) {
          const parentCategoryName =
            categoryMap.get(parent.categoryId ?? '') ??
            transaction.categoryName
          form.setEditingTransaction({
            tx: parent,
            categoryName: parentCategoryName,
            accountName: transaction.accountName,
            detail: transaction.detail,
          })
          setIsEditorOpen(true)
          return
        }
      }
      form.setEditingTransaction(transaction);
      setIsEditorOpen(true);
    },
    [form, transactions, categoryMap],
  );

  const closeEditor = useCallback(() => {
    form.resetForm();
    setIsEditorOpen(false);
  }, [form]);

  // Ratio: |R| / P. When P=0, ratio is 0 (no wave, no overflow).
  // Use the FILTERED R so the wave fill matches the list (and
  // a mixed-pillar leaf shows the wave for its bubble's pillar
  // side only).
  const ratio = planned > 0 ? Math.min(Math.abs(filteredRealized) / planned, 1) : 0;
  const isOver = planned > 0 && Math.abs(filteredRealized) > planned;
  const progressColor = isOver
    ? '#8a3a34'
    : colors.success;

  const totalRows =
    pendingRecurring.length +
    groupedTransactions.reduce((n, g) => n + g.items.length, 0);

  return (
    <>
      <Sheet
        visible={visible}
        onClose={onClose}
        mode="list"
        width={isDesktop ? 640 : undefined}
        title={categoryName}
        subtitle={`${t('finance.budget_view_realized')} / ${t('finance.budget_view_planned')}`}
        headerRight={
          <View style={styles.headerRight}>
            {onEditBudget ? (
              <Pressable
                onPress={onEditBudget}
                hitSlop={8}
                accessibilityLabel={t('common.edit')}
              >
                <Pencil size={18} color={colors.subtext} />
              </Pressable>
            ) : null}
            {onDeleteForThisMonth ? (
              <Pressable
                onPress={onDeleteForThisMonth}
                hitSlop={8}
                accessibilityLabel={t('finance.budget_delete_for_this_month_aria')}
              >
                <Trash2 size={18} color={colors.subtext} />
              </Pressable>
            ) : null}
            {onRestoreForThisMonth ? (
              <Pressable
                onPress={onRestoreForThisMonth}
                hitSlop={8}
                accessibilityLabel={t('finance.budget_restore_for_this_month_aria')}
              >
                <RotateCcw size={18} color={colors.subtext} />
              </Pressable>
            ) : null}
            <View style={[styles.swatch, { backgroundColor: color }]} />
          </View>
        }
        scrollable={false}
        maxBodyHeight={480}
      >
        {isLoading ? (
          <View style={styles.loading}>
            <Body>{t('common.loading')}</Body>
          </View>
        ) : (
          <>
            {/* Progress bar — red-shifted if over 100%. */}
            <View className="bg-border" style={styles.progressTrack}>
              <View
                style={[
                  styles.progressFill,
                  {
                    width: `${Math.round(ratio * 100)}%`,
                    backgroundColor: progressColor,
                  },
                ]}
              />
            </View>
            {/* Subtitle with the realized/planned amounts. Uses
                the FILTERED R so the totals match the list (and
                a mixed-pillar leaf like Alquiler shows R=10
                for the expense side, not the engine's R=40
                which is the net of +50/-5). */}
            <Body color="subtext" style={styles.amountLine}>
              {`${formatFinanceAmount(filteredRealized)} / ${formatFinanceAmount(planned)}`}
            </Body>
            {pendingRecurring.length === 0 && groupedTransactions.length === 0 ? (
              // The empty state is shown when there's nothing to
              // list. We render it directly (no `flex: 1` wrapper)
              // because the Sheet body has no fixed height — a
              // `flex: 1` inside would collapse to 0 and the
              // empty state would be invisible. The body is
              // sized to its content; the Sheet's `maxBodyHeight`
              // caps it from above.
              <View style={styles.emptyState}>
                <EmptyState title={t('finance.no_transactions')} />
              </View>
            ) : compactMobile ? (
              // XA2 mobile: compact "category — planned/realized"
              // summary (the progress bar + amount line above are
              // the card) with a count and "Ver detalle completo"
              // to expand the full list.
              <View style={styles.mobileSummary}>
                <Caption color="subtext">
                  {t('finance.transactions_count', { count: totalRows })}
                </Caption>
                <Button
                  label={t('finance.view_full_detail')}
                  variant="secondary"
                  onPress={() => setShowFull(true)}
                />
              </View>
            ) : (
              // The SectionList needs a definite height to render
              // its rows. The `minHeight` here ensures the list is
              // at least the full body height even when it has
              // few rows; the body's `maxBodyHeight` caps the
              // upper bound.
              <SectionList
                sections={groupedTransactions.map((g) => ({
                  title: g.label,
                  data: g.items,
                }))}
                keyExtractor={(item) => String(item.tx.id)}
                style={styles.list}
                contentContainerStyle={styles.listContent}
                showsVerticalScrollIndicator={false}
                renderSectionHeader={({ section }) => (
                  <Micro
                    color="subtext"
                    style={styles.sectionHeader}
                  >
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
                        <PendingRecurringRow
                          key={item.recurringId}
                          item={item}
                          onPress={handleCreateFromRecurring}
                          accountName={accountNameMap.get(item.accountId)}
                          isActionable={isPastMonth}
                        />
                      ))}
                    </SheetSection>
                  ) : null
                }
              />
            )}
          </>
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

type PendingRecurringItem = {
  recurringId: string;
  name: string;
  amount: number;
  actualAmount: number;
  dayOfMonth: number;
  frequency: string;
  dayOfWeek: number;
  daysOfMonth: number[];
  interval: number;
  monthOfYear: number;
  kind: string;
  accountId: string;
  loanId: string | undefined;
  categoryId: string;
};

function PendingRecurringRow({
  item,
  onPress,
  accountName,
  isActionable,
}: {
  item: PendingRecurringItem;
  onPress: (item: PendingRecurringItem) => void;
  accountName?: string;
  isActionable: boolean;
}) {
  // useTheme remainder: lucide chevron icon color prop takes a string, not a var.
  const { colors, tokens } = useTheme();
  const isIncome = item.kind === 'income';
  const pendingAmount = item.amount - item.actualAmount;

  const freq = item.frequency ?? 'monthly';
  let freqLabel = t('finance.frequency_monthly');
  if (freq === 'daily') freqLabel = t('finance.frequency_daily');
  else if (freq === 'weekly') freqLabel = t('finance.frequency_weekly');
  else if (freq === 'semiMonthly') freqLabel = t('finance.frequency_semiMonthly');
  else if (freq === 'intervalMonths')
    freqLabel = t('finance.every_n_months').replace('N', String(item.interval ?? 2));
  else if (freq === 'yearly') freqLabel = t('finance.frequency_yearly');
  else if (freq === 'intervalYears')
    freqLabel = t('finance.every_n_years').replace('N', String(item.interval ?? 2));

  let dayLabel = '';
  if (freq === 'monthly' || freq === 'intervalMonths') {
    dayLabel = item.dayOfMonth === 0 ? ' \u00B7 \u00DAltimo d\u00EDa' : ` \u00B7 D\u00EDa ${item.dayOfMonth}`;
  } else if (freq === 'semiMonthly' && item.daysOfMonth && item.daysOfMonth.length >= 2) {
    const d1 = item.daysOfMonth[0] === 0 ? '\u00FAltimo' : item.daysOfMonth[0];
    const d2 = item.daysOfMonth[1] === 0 ? '\u00FAltimo' : item.daysOfMonth[1];
    dayLabel = ` \u00B7 D\u00EDas ${d1}, ${d2}`;
  } else if (freq === 'yearly' || freq === 'intervalYears') {
    dayLabel = item.dayOfMonth === 0 ? ' \u00B7 \u00DAltimo d\u00EDa' : ` \u00B7 D\u00EDa ${item.dayOfMonth}`;
  }

  const subtitle = freqLabel + dayLabel;
  const badge = accountName ? { label: accountName, tone: 'neutral' as const } : undefined;

  if (!isActionable) {
    return (
      <DataCard
        density="compact"
        title={item.name}
        subtitle={subtitle}
        badge={badge}
        headerValue={{
          value: `${isIncome ? '+' : '-'}${formatFinanceAmount(pendingAmount)}`,
          valueColor: isIncome ? 'success' : 'danger',
        }}
        style={{ opacity: 0.7 }}
        accessibilityLabel={item.name}
      />
    );
  }

  return (
    <Pressable
      onPress={() => onPress(item)}
      style={({ pressed }) => [
        styles.pendingCard,
        { backgroundColor: pressed ? tokens.overlay.pressed : 'transparent' },
      ]}
      accessibilityLabel={t('finance.create_transaction_from_recurring', { name: item.name })}
    >
      <DataCard
        density="compact"
        title={item.name}
        subtitle={subtitle}
        badge={badge}
        headerValue={{
          value: `${isIncome ? '+' : '-'}${formatFinanceAmount(pendingAmount)}`,
          valueColor: isIncome ? 'success' : 'danger',
        }}
        trailing={
          <View style={styles.chevron}>
            <ChevronRight size={18} color={colors.subtext} />
          </View>
        }
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  loading: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 32,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  swatch: {
    width: 14,
    height: 14,
    borderRadius: 7,
  },
  progressTrack: {
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
    marginBottom: 8,
  },
  progressFill: {
    height: '100%',
    borderRadius: 3,
  },
  amountLine: {
    fontSize: 12,
    marginBottom: 12,
  },
  sectionHeader: {
    letterSpacing: 1,
    paddingHorizontal: 4,
    paddingVertical: 8,
  },
  // The Sheet body has no fixed height, so a `flex: 1` wrapper
  // around the empty state would collapse to 0 and the empty
  // state would be invisible. We give the empty state a
  // minimum height that gives it room to render its icon and
  // message, and the body's `maxBodyHeight` caps the upper bound.
  emptyState: {
    minHeight: 180,
    justifyContent: 'center',
  },
  // Same reason for the SectionList: it needs a definite height
  // to render its rows. The `minHeight` keeps the list usable
  // when it has few rows.
  list: {
    minHeight: 180,
  },
  listContent: {
    paddingBottom: 12,
  },
  mobileSummary: {
    gap: 12,
    paddingTop: 4,
  },
  pendingCard: {},
  chevron: {
    marginLeft: 8,
  },
});
