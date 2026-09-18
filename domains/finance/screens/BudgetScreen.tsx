
import { t } from '@/i18n';
import { Body, EmptyState, ScreenSkeleton, SwipeableTabs } from '@/shared/ui/components';
import { Screen } from '@/shared/ui/layout';
import { useTheme } from '@/shared/ui/theme';
import { Eye, EyeOff, LayoutGrid, List, Table, WalletCards } from 'lucide-react-native';
import { useCallback, useMemo, useRef, useState, useEffect } from 'react';
import { Pressable, StyleSheet, TouchableOpacity, View } from 'react-native';

import { useConfirm } from '@/shared/ui/components/sheets/ConfirmDialogProvider';
import { type Id } from '@/lib/convex/queries';
import { BudgetCalendarView, CategoriesStoresBar, GlobalCreateFab, MonthlyFundingView, PillarListView } from '../components';
import { BubbleCanvas } from '../components/bubble/BubbleCanvas';
import { BudgetRuleFormModal } from '../components/create/BudgetRuleFormModal';
import { BudgetTabContent } from '../components/budget/BudgetTabContent';
import { BudgetSwitcher } from '../components/budget/BudgetSwitcher';
import { YearGrid } from '../components/budget/YearGrid';
import {
  useBudgetActiveTab,
  useBudgetViewMode,
  useActiveBudgetRow,
  useBudgetView,
  useBudgetRuleForm,
  type PresupuestoViewMode,
} from '../hooks';
import { toMonthKey } from '../hooks/useFinanceDashboard';
import { flattenCategoryTree, formatFinanceMonthLabel } from '../utils';
import { markPerformanceOnce } from '@/lib/performance/diagnostics';
import { resolveErrorMessage } from '@/shared/utils/resolveErrorMessage';

type ViewMode = PresupuestoViewMode;

function ViewToggleGroup({
  value,
  onChange,
}: {
  value: ViewMode;
  onChange: (next: ViewMode) => void;
}) {
  // useTheme remainder: lucide icon `color` props take strings, not vars.
  const { colors } = useTheme();
  const options: { key: ViewMode; icon: typeof List; label: string }[] = [
    { key: 'bubble', icon: LayoutGrid, label: t('finance.budget_view_bubble') },
    { key: 'list', icon: List, label: t('finance.budget_view_list') },
    { key: 'table', icon: Table, label: t('finance.budget_view_table') },
    { key: 'funding', icon: WalletCards, label: t('finance.budget_view_funding') },
  ];
  return (
    <View
      style={styles.viewToggleGroup}
      className="border-border bg-card"
    >
      {options.map((opt) => {
        const Icon = opt.icon;
        const isActive = opt.key === value;
        return (
          <TouchableOpacity
            key={opt.key}
            onPress={() => onChange(opt.key)}
            style={styles.viewToggleOption}
            className={isActive ? 'bg-primary' : undefined}
            accessibilityRole="button"
            accessibilityLabel={opt.label}
            accessibilityState={{ selected: isActive }}
            {...({ 'aria-pressed': isActive } as const)}
          >
            <Icon
              size={18}
              color={isActive ? colors.onPrimary : colors.text}
            />
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

export function BudgetScreen() {
  const readyMarked = useRef(false);
  // useTheme remainder: lucide icon `color` props take strings, not vars.
  const { colors } = useTheme();
  const { showConfirm } = useConfirm();
  const [selectedMonthKey, setSelectedMonthKey] = useState(toMonthKey(new Date()));
  const [tableYear, setTableYear] = useState<number>(new Date().getFullYear());
  const { active: activeBudget } = useActiveBudgetRow();
  // One view hook composes every budget read for this screen (rebuild
  // finance 02-C): month tree + year grid + rules/categories + monthly
  // planning + pillar bubble view, plus the ensure-default-budget side
  // effect (Finding #7, FULL_UI_AUDIT_FINDINGS §4.7). Writes refresh the
  // shared reads on their own via the write-count runtime.
  const budget = useBudgetView(activeBudget?._id ?? null, selectedMonthKey, tableYear);
  const {
    tree,
    treeLoading,
    yearGrid,
    rules: allRules,
    categories,
    screenDataLoading,
    archiveFromMonth,
    restoreFromMonth,
    planning: monthlyPlanning,
  } = budget;
  // Keep the bubble canvas mounted while a new runtime key is warming
  // (for example when the active budget resolves after the first render).
  // Unmounting it here causes a visible blank frame and loses its stable
  // bubble snapshot.
  const lastTreeRef = useRef<typeof tree>(undefined);
  if (tree) lastTreeRef.current = tree;
  const visibleTree = tree ?? lastTreeRef.current;
  const { viewMode, setViewMode } = useBudgetViewMode();
  const [editingRuleId, setEditingRuleId] = useState<Id<'finance_budget_rules'> | null>(null);
  useEffect(() => {
    if (!readyMarked.current && !treeLoading && !screenDataLoading) {
      readyMarked.current = true;
      markPerformanceOnce('finance.budget-ready');
    }
  }, [screenDataLoading, treeLoading]);
  const editForm = useBudgetRuleForm('expense', { ruleId: editingRuleId });

  const { tab, setTab, activeIndex, onChangeTab } = useBudgetActiveTab();

  const [showDeviation, setShowDeviation] = useState(false);
  const toggleShowDeviation = useCallback(() => setShowDeviation((p) => !p), []);

  const monthLabel = useMemo(
    () => formatFinanceMonthLabel(selectedMonthKey, 'picker'),
    [selectedMonthKey],
  );

  const handleEditBudget = useCallback(
    (categoryId: string) => {
      const rule = (allRules ?? []).find((r) => r.categoryId === categoryId);
      if (rule) setEditingRuleId(rule.ruleId as Id<'finance_budget_rules'>);
    },
    [allRules],
  );

  // "Delete for this month" — the trash icon in the budget
  // popup. Detonates the recurring rule into one_month rules
  // so the past keeps its historical budget while the
  // currently-viewed month goes to 0. The confirmation counts
  // how many past months will be frozen so the user can see
  // the impact before confirming.
  const handleDeleteForThisMonth = useCallback(
    (categoryId: string) => {
      const rule = (allRules ?? []).find((r) => r.categoryId === categoryId);
      if (!rule) return;
      // Count past months between the rule's createdAt and
      // the currently-viewed month. Mirrors the cap on the
      // server side (60) so the user-facing count matches the
      // actual preservation.
      const created = new Date(rule.createdAt);
      const startMonthKey = `${created.getUTCFullYear()}-${String(created.getUTCMonth() + 1).padStart(2, '0')}`;
      const pastCount = monthsBetween(startMonthKey, selectedMonthKey);
      const monthLabel = formatFinanceMonthLabel(selectedMonthKey, 'long');
      const message =
        pastCount > 0
          ? t('finance.budget_delete_for_this_month_confirm')
              .replace('{month}', monthLabel)
              .replace('{count}', String(pastCount))
          : t('finance.budget_delete_for_this_month_no_history')
              .replace('{month}', monthLabel);
      showConfirm({
        title: t('finance.budget_delete_for_this_month'),
        message,
        confirmLabel: t('finance.budget_delete_for_this_month'),
        destructive: true,
        onConfirm: () => {
          void archiveFromMonth(rule.ruleId, selectedMonthKey);
        },
      });
    },
    [allRules, archiveFromMonth, selectedMonthKey, showConfirm],
  );

  const handleRestoreForThisMonth = useCallback(
    (categoryId: string, pillar: 'income' | 'expense') => {
      showConfirm({
        title: t('finance.budget_restore_for_this_month'),
        message: t('finance.budget_restore_for_this_month_confirm').replace(
          '{month}',
          formatFinanceMonthLabel(selectedMonthKey, 'long'),
        ),
        confirmLabel: t('finance.budget_restore_for_this_month'),
        onConfirm: () => {
          void restoreFromMonth(categoryId, pillar, selectedMonthKey);
        },
      });
    },
    [restoreFromMonth, selectedMonthKey, showConfirm],
  );

  const goToPrevMonth = useCallback(() => {
    const [y, m] = selectedMonthKey.split('-').map(Number);
    setSelectedMonthKey(toMonthKey(new Date(y, m - 2, 1)));
  }, [selectedMonthKey]);

  const goToNextMonth = useCallback(() => {
    const [y, m] = selectedMonthKey.split('-').map(Number);
    setSelectedMonthKey(toMonthKey(new Date(y, m, 1)));
  }, [selectedMonthKey]);

  const goToPrevYear = useCallback(() => setTableYear((y) => y - 1), []);
  const goToNextYear = useCallback(() => setTableYear((y) => y + 1), []);

  const emptyEngineState = (
    <EmptyState
      title={t('finance.no_active_budget')}
      description={t('finance.no_active_budget_hint')}
      actionLabel={t('finance.no_active_budget_cta_go')}
      onAction={() => setTab('templates')}
    />
  );

  const bubblesContent = (
    <>
      {viewMode === 'table' ? (
        <>
          <View style={styles.toolbarRow}>
            <View style={styles.monthPicker} className="border-border bg-card">
              <Pressable onPress={goToPrevYear} style={styles.arrowButton} accessibilityRole="button" accessibilityLabel={t('finance.previous_year')}>
                <Body color="subtext" style={styles.arrowText}>{'\u2039'}</Body>
              </Pressable>
              <View style={styles.monthLabelContainer}>
                <Body style={styles.monthLabel} numberOfLines={1}>{tableYear}</Body>
              </View>
              <Pressable onPress={goToNextYear} style={styles.arrowButton} accessibilityRole="button" accessibilityLabel={t('finance.next_year')}>
                <Body color="subtext" style={styles.arrowText}>{'\u203A'}</Body>
              </Pressable>
            </View>
            <BudgetSwitcher compact />
            <ViewToggleGroup
              value={viewMode}
              onChange={setViewMode}
            />
            <TouchableOpacity
              onPress={toggleShowDeviation}
              style={[
                styles.viewToggleOption,
                {
                  borderWidth: 1,
                  borderRadius: 8,
                },
              ]}
              className={showDeviation ? 'bg-primary border-border' : 'bg-card border-border'}
            >
              {showDeviation ? <EyeOff size={18} color={colors.onPrimary} /> : <Eye size={18} color={colors.text} />}
            </TouchableOpacity>
          </View>
          {yearGrid ? (
            <YearGrid
              year={tableYear}
              grid={yearGrid}
              showDeviation={showDeviation}
              categories={(categories ?? []) as unknown as { id: Id<'finance_categories'>; name: string; parentIds?: Id<'finance_categories'>[]; isLeaf: boolean }[]}
            />
          ) : (
            <Body color="subtext" align="center" style={{ paddingVertical: 60 }}>
              {t('common.loading')}
            </Body>
          )}
        </>
      ) : (
        <>
          <View style={styles.toolbarRow}>
            <View style={styles.monthPicker} className="border-border bg-card">
              <Pressable onPress={goToPrevMonth} style={styles.arrowButton} accessibilityRole="button" accessibilityLabel={t('finance.previous_month')}>
                <Body color="subtext" style={styles.arrowText}>{'\u2039'}</Body>
              </Pressable>
              <View style={styles.monthLabelContainer}>
                <Body style={styles.monthLabel} numberOfLines={1}>{monthLabel}</Body>
              </View>
              <Pressable onPress={goToNextMonth} style={styles.arrowButton} accessibilityRole="button" accessibilityLabel={t('finance.next_month')}>
                <Body color="subtext" style={styles.arrowText}>{'\u203A'}</Body>
              </Pressable>
            </View>
            <BudgetSwitcher compact />
            <ViewToggleGroup
              value={viewMode}
              onChange={setViewMode}
            />
          </View>

          {/* Keep the last tree mounted while the active-budget key warms. */}
          {/* eslint-disable-next-line react-hooks/refs */}
          {viewMode === 'funding' ? (
            monthlyPlanning.isLoading && !monthlyPlanning.model ? <ScreenSkeleton rows={4} showHeader={false} /> : monthlyPlanning.error ? <Body color="danger" align="center" accessibilityRole="alert" style={{ paddingVertical: 60 }}>{resolveErrorMessage(monthlyPlanning.error)}</Body> : monthlyPlanning.model ? <MonthlyFundingView model={monthlyPlanning.model} /> : <Body color="subtext" align="center" style={{ paddingVertical: 60 }}>{t('finance.monthly_planning_empty')}</Body>
          ) : treeLoading && !visibleTree ? (
            <ScreenSkeleton rows={3} showHeader={false} />
          ) : visibleTree && visibleTree.isEmpty ? (
            emptyEngineState
          ) : visibleTree ? (
            viewMode === 'bubble' ? (
              <BubbleCanvas monthKey={selectedMonthKey} onEditBudget={handleEditBudget} onDeleteForThisMonth={handleDeleteForThisMonth} onRestoreForThisMonth={handleRestoreForThisMonth} allRules={allRules as any} />
            ) : (
              <PillarListView monthKey={selectedMonthKey} onEditBudget={handleEditBudget} onDeleteForThisMonth={handleDeleteForThisMonth} allRules={allRules as any} />
            )
          ) : null}
        </>
      )}
    </>
  );

  const plantillasContent = (
    <>
      <CategoriesStoresBar />
      <BudgetTabContent />
    </>
  );

  return (
    <>
      <View style={{ flex: 1 }}>
        <SwipeableTabs activeIndex={activeIndex} onChangeTab={onChangeTab}>
          <SwipeableTabs.Screen title={t('finance.tab_bubbles')}>
            <Screen
              safeAreaEdges={['left', 'right']}
              scrollable
              contentClassName="px-2"
            >
              {bubblesContent}
            </Screen>
          </SwipeableTabs.Screen>
          <SwipeableTabs.Screen title={t('finance.tab_plantillas')}>
            <Screen scrollable safeAreaEdges={['left', 'right']} contentClassName="px-2">
              {plantillasContent}
            </Screen>
          </SwipeableTabs.Screen>
        </SwipeableTabs>
        {tab === 'bubbles' && viewMode !== 'table' ? <GlobalCreateFab /> : null}
      </View>

      {editingRuleId ? (
        <BudgetRuleFormModal
          visible
          mode="edit"
          form={editForm}
          categories={flattenCategoryTree(
            (categories ?? []) as unknown as { id: Id<'finance_categories'>; name: string; parentIds?: Id<'finance_categories'>[] }[],
          ).map((c) => ({ id: c.id, name: c.name, depth: c.depth }))}
          onClose={() => setEditingRuleId(null)}
          onSuccess={() => setEditingRuleId(null)}
          onArchive={async () => {
            const ok = await editForm.handleArchive();
            if (ok) setEditingRuleId(null);
            return ok;
          }}
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  toolbarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 4,
    marginBottom: 12,
    position: 'relative',
    zIndex: 100,
  },
  viewToggleGroup: {
    flexDirection: 'row',
    height: 36,
    borderRadius: 8,
    borderWidth: 1,
    overflow: 'hidden',
  },
  viewToggleOption: {
    width: 36,
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
  },
  monthPicker: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    borderRadius: 20,
    borderWidth: 1,
  },
  arrowButton: {
    width: 32,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 4,
  },
  arrowText: {
    fontWeight: '700',
    fontSize: 18,
  },
  monthLabelContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  monthLabel: {
    fontWeight: '700',
    fontSize: 15,
  },
});

/**
 * Returns the number of monthKeys strictly between `from`
 * and `to` (both "YYYY-MM"). Returns 0 if `from >= to` or
 * either is malformed. Used by the "delete for this month"
 * confirmation to count how many past months will be
 * frozen. Mirrors the server-side enumeration in
 * `archiveBudgetRuleFromMonth`.
 */
function monthsBetween(from: string, to: string): number {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(from);
  const n = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(to);
  if (!m || !n) return 0;
  const fromYear = Number(m[1]);
  const fromMonth = Number(m[2]);
  const toYear = Number(n[1]);
  const toMonth = Number(n[2]);
  return (toYear - fromYear) * 12 + (toMonth - fromMonth);
}
