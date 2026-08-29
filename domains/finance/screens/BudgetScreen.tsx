
import { useResponsiveLayout } from '@/shared/hooks/useResponsiveLayout';
import { t } from '@/i18n';
import { Body, EmptyState, ScreenSkeleton, SwipeableTabs } from '@/shared/ui/components';
import { Screen } from '@/shared/ui/layout';
import { DatePickerField } from '@/shared/ui/components/sheets/DatePickerField';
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
  useBudgetTree,
  useBudgetYearGrid,
  useEditBudgetRuleForm,
  useBudgetActiveTab,
  useBudgetViewMode,
  useBudgetScreenData,
  useMonthlyPlanning,
  type PresupuestoActiveTab,
  type PresupuestoViewMode,
} from '../hooks';
import { toMonthKey } from '../hooks/useFinanceDashboard';
import { flattenCategoryTree, formatFinanceMonthLabel } from '../utils';
import { markPerformanceOnce } from '@/lib/performance/diagnostics';
import { resolveErrorMessage } from '@/shared/utils/resolveErrorMessage';

/** Tablet/web cutoff for the table/planning view. The "useResponsiveLayout"
 *  hook reports `compact: true` below 380px width. We use a
 *  separate constant (768px) so a small phone in landscape still
 *  gets the bubbles/list toggle only. */
const TABLE_MIN_WIDTH = 768;

type ViewMode = PresupuestoViewMode;

function ViewToggleGroup({
  value,
  showTable,
  onChange,
}: {
  value: ViewMode;
  showTable: boolean;
  onChange: (next: ViewMode) => void;
}) {
  const { colors } = useTheme();
  const options: { key: ViewMode; icon: typeof List; label: string }[] = [
    { key: 'bubble', icon: LayoutGrid, label: t('finance.budget_view_bubble') },
    { key: 'list', icon: List, label: t('finance.budget_view_list') },
  ];
  if (showTable) {
    options.push({ key: 'table', icon: Table, label: t('finance.budget_view_table') });
  }
  options.push({ key: 'funding', icon: WalletCards, label: t('finance.budget_view_funding') });
  return (
    <View
      style={[
        styles.viewToggleGroup,
        { borderColor: colors.border, backgroundColor: colors.card },
      ]}
    >
      {options.map((opt) => {
        const Icon = opt.icon;
        const isActive = opt.key === value;
        return (
          <TouchableOpacity
            key={opt.key}
            onPress={() => onChange(opt.key)}
            style={[
              styles.viewToggleOption,
              isActive ? { backgroundColor: colors.primary } : null,
            ]}
            accessibilityRole="button"
            accessibilityLabel={opt.label}
            accessibilityState={{ selected: isActive }}
          >
            <Icon
              size={18}
              color={isActive ? '#fff' : colors.text}
            />
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

export function BudgetScreen() {
  const readyMarked = useRef(false);
  const { colors } = useTheme();
  const { showConfirm } = useConfirm();
  const [selectedMonthKey, setSelectedMonthKey] = useState(toMonthKey(new Date()));
  const [tableYear, setTableYear] = useState<number>(new Date().getFullYear());
  const { tree, isLoading: treeLoading } = useBudgetTree(selectedMonthKey);
  // Keep the bubble canvas mounted while a new runtime key is warming
  // (for example when the active budget resolves after the first render).
  // Unmounting it here causes a visible blank frame and loses its stable
  // bubble snapshot.
  const lastTreeRef = useRef<typeof tree>(undefined);
  if (tree) lastTreeRef.current = tree;
  const visibleTree = tree ?? lastTreeRef.current;
  const { viewMode, setViewMode } = useBudgetViewMode();
  const { width } = useResponsiveLayout();
  const showTableOption = width >= TABLE_MIN_WIDTH;
  const tableGrid = useBudgetYearGrid(tableYear);
  const [editingRuleId, setEditingRuleId] = useState<Id<'finance_budget_rules'> | null>(null);

  const { rules: allRules, categories, isLoading: screenDataLoading, archiveFromMonth, restoreFromMonth } = useBudgetScreenData();
  const monthlyPlanning = useMonthlyPlanning(selectedMonthKey);
  useEffect(() => {
    if (!readyMarked.current && !treeLoading && !screenDataLoading) {
      readyMarked.current = true;
      markPerformanceOnce('finance.budget-ready');
    }
  }, [screenDataLoading, treeLoading]);
  const editForm = useEditBudgetRuleForm(editingRuleId);

  const { tab, setTab } = useBudgetActiveTab();

  const [showDeviation, setShowDeviation] = useState(false);
  const toggleShowDeviation = useCallback(() => setShowDeviation((p) => !p), []);

  const [ySel, mSel] = selectedMonthKey.split('-').map(Number);
  const selectedDate = useMemo(() => new Date(ySel, mSel - 1, 1), [ySel, mSel]);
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

  const handleDateChange = useCallback((newDate: Date) => {
    setSelectedMonthKey(toMonthKey(newDate));
  }, []);

  const emptyEngineState = (
    <EmptyState
      title={t('finance.no_active_budget')}
      description={t('finance.no_active_budget_hint')}
      actionLabel={t('finance.no_active_budget_cta_go')}
      onAction={() => setTab('plantillas')}
    />
  );

  const bubblesContent = (
    <>
      {viewMode === 'table' ? (
        <>
          <View style={styles.toolbarRow}>
            <View style={[styles.monthPicker, { borderColor: colors.border, backgroundColor: colors.card }]}>
              <Pressable onPress={goToPrevYear} style={styles.arrowButton}>
                <Body color="subtext" style={styles.arrowText}>{'\u2039'}</Body>
              </Pressable>
              <View style={styles.monthLabelContainer}>
                <Body style={styles.monthLabel} numberOfLines={1}>{tableYear}</Body>
              </View>
              <Pressable onPress={goToNextYear} style={styles.arrowButton}>
                <Body color="subtext" style={styles.arrowText}>{'\u203A'}</Body>
              </Pressable>
            </View>
            <BudgetSwitcher />
            <ViewToggleGroup
              value={viewMode}
              showTable={showTableOption}
              onChange={setViewMode}
            />
            <TouchableOpacity
              onPress={toggleShowDeviation}
              style={[
                styles.viewToggleOption,
                {
                  backgroundColor: showDeviation ? colors.primary : colors.card,
                  borderColor: colors.border,
                  borderWidth: 1,
                  borderRadius: 8,
                },
              ]}
              accessibilityRole="button"
              accessibilityLabel={showDeviation ? t('finance.hide_deviation') : t('finance.show_deviation')}
            >
              {showDeviation ? <EyeOff size={18} color="#fff" /> : <Eye size={18} color={colors.text} />}
            </TouchableOpacity>
          </View>
          {tableGrid.grid ? (
            <YearGrid
              year={tableYear}
              grid={tableGrid.grid}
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
            <View style={[styles.monthPicker, { borderColor: colors.border, backgroundColor: colors.card }]}>
              <Pressable onPress={goToPrevMonth} style={styles.arrowButton}>
                <Body color="subtext" style={styles.arrowText}>{'\u2039'}</Body>
              </Pressable>
              <DatePickerField
                value={toMonthKey(selectedDate) + '-01'}
                onChange={(dayKey) => handleDateChange(new Date(dayKey + 'T12:00:00'))}
                monthLabel={monthLabel}
              />
              <Pressable onPress={goToNextMonth} style={styles.arrowButton}>
                <Body color="subtext" style={styles.arrowText}>{'\u203A'}</Body>
              </Pressable>
            </View>
            <BudgetSwitcher compact />
            <ViewToggleGroup
              value={viewMode}
              showTable={showTableOption}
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

  const TAB_INDEX: Record<PresupuestoActiveTab, number> = { bubbles: 0, plantillas: 1 };
  const INDEX_TAB: Record<number, PresupuestoActiveTab> = { 0: 'bubbles', 1: 'plantillas' };

  return (
    <>
      <View style={{ flex: 1 }}>
        <SwipeableTabs
          initialIndex={TAB_INDEX[tab]}
          onChangeTab={(index) => setTab(INDEX_TAB[index])}
        >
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
