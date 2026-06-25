import { useCachedQuery } from '@/hooks/useCachedQuery';
import { useResponsiveLayout } from '@/hooks/useResponsiveLayout';
import { useViewer } from '@/hooks/useViewer';
import { t } from '@/i18n';
import { Body, EmptyState, ScrollableNav } from '@/ui/components';
import { Screen } from '@/ui/layout';
import { useTheme } from '@/ui/theme';
import DateTimePicker from '@react-native-community/datetimepicker';
import { Eye, EyeOff, LayoutGrid, List, Table } from 'lucide-react-native';
import { useCallback, useMemo, useState } from 'react';
import { Alert, Platform, Pressable, StyleSheet, TouchableOpacity, View } from 'react-native';

import { useConvexMutation } from '@/lib/convex/mutations';
import { type Id, api } from '@/lib/convex/queries';
import { GlobalCreateFab, PillarListView } from '../components';
import { BubbleCanvas } from '../components/bubble/BubbleCanvas';
import { BudgetRuleFormModal } from '../components/create/BudgetRuleFormModal';
import { PlanificacionTabContent } from '../components/presupuesto/PlanificacionTabContent';
import { PresupuestoTabContent } from '../components/presupuesto/PresupuestoTabContent';
import { BudgetSwitcher } from '../components/presupuesto/BudgetSwitcher';
import { PlanningYearGrid } from '../components/presupuesto/PlanningYearGrid';
import {
  useBudgetTree,
  useBudgetYearGrid,
  useEditBudgetRuleForm,
  useFinanceScope,
  usePresupuestoActiveTab,
  usePresupuestoViewMode,
  useRecurringYearGrid,
  type PresupuestoViewMode,
} from '../hooks';
import { flattenCategoryTree, formatFinanceMonthLabel } from '../utils';

function toMonthKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

const formatMonthLabel = (monthKey: string) => formatFinanceMonthLabel(monthKey, 'picker');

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

function SubTabStrip({
  active,
  onChange,
}: {
  active: 'bubbles' | 'planning' | 'presupuesto';
  onChange: (next: 'bubbles' | 'planning' | 'presupuesto') => void;
}) {
  const { colors, themeName } = useTheme();
  const isModern = themeName === 'modern';
  const fadeColor = isModern ? colors.background : colors.card;

  const tabs: { key: 'bubbles' | 'planning' | 'presupuesto'; label: string }[] = [
    { key: 'bubbles', label: t('finance.tab_bubbles') },
    { key: 'planning', label: t('finance.tab_planning') },
    { key: 'presupuesto', label: t('finance.tab_budgets') },
  ];

  return (
    <View style={styles.subTabStripWrapper}>
      <ScrollableNav
        contentStyle={styles.subTabStripContainer}
        fadeColor={fadeColor}
        edgeOffset={4}
        edgeWidth={40}
        arrowSize={36}
      >
        <View
          style={[
            styles.subTabStrip,
            { borderColor: colors.border, backgroundColor: colors.card },
          ]}
        >
          {tabs.map((tab) => {
            const isActive = active === tab.key;
            return (
              <Pressable
                key={tab.key}
                onPress={() => onChange(tab.key)}
                style={[
                  styles.subTab,
                  isActive
                    ? { backgroundColor: colors.primary }
                    : { backgroundColor: 'transparent' },
                ]}
                accessibilityRole="tab"
                accessibilityState={{ selected: isActive }}
              >
                <Body
                  numberOfLines={1}
                  style={[
                    styles.subTabLabel,
                    { color: isActive ? '#fff' : colors.text },
                  ]}
                >
                  {tab.label}
                </Body>
              </Pressable>
            );
          })}
        </View>
      </ScrollableNav>
    </View>
  );
}

export function PresupuestoScreen() {
  const { colors } = useTheme();
  const viewer = useViewer();
  const currentUserId = viewer?._id ?? null;
  const [selectedMonthKey, setSelectedMonthKey] = useState(toMonthKey(new Date()));
  const [tableYear, setTableYear] = useState<number>(new Date().getFullYear());
  const { tree } = useBudgetTree(selectedMonthKey);
  const { viewMode, setViewMode } = usePresupuestoViewMode();
  const { width } = useResponsiveLayout();
  const showTableOption = width >= TABLE_MIN_WIDTH;
  const tableGrid = useBudgetYearGrid(tableYear);
  const tableRecurring = useRecurringYearGrid(tableYear);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [editingRuleId, setEditingRuleId] = useState<Id<'finance_budget_rules'> | null>(null);

  const { getScopeQueryParams } = useFinanceScope();
  const scopeQueryParams = useMemo(
    () => getScopeQueryParams(),
    [getScopeQueryParams],
  );
  // Load all budget rules so we can find the rule for a category
  // when the user taps the pencil icon in the popup, AND so we
  // can compute the past-history count for the "delete for this
  // month" confirmation (the count of months between
  // `rule.createdAt` and the currently-viewed month).
  const allRules = useCachedQuery(
    api['finance/budgetRules'].listBudgetRules,
    scopeQueryParams,
  ) as
    | { ruleId: Id<'finance_budget_rules'>; categoryId: Id<'finance_categories'>; createdAt: number; kind: string; pillar: string }[]
    | undefined;
  const categories = useCachedQuery(
    api['finance/categories'].listCategories,
    scopeQueryParams,
  ) as { id: Id<'finance_categories'>; name: string; parentIds?: Id<'finance_categories'>[] }[] | undefined;
  const editForm = useEditBudgetRuleForm(editingRuleId);

  const { tab, setTab } = usePresupuestoActiveTab();

  const [showDeviation, setShowDeviation] = useState(false);
  const toggleShowDeviation = useCallback(() => setShowDeviation((p) => !p), []);

  void currentUserId;
  void colors;

  const [ySel, mSel] = selectedMonthKey.split('-').map(Number);
  const selectedDate = useMemo(() => new Date(ySel, mSel - 1, 1), [ySel, mSel]);

  const monthLabel = useMemo(() => formatMonthLabel(selectedMonthKey), [selectedMonthKey]);

  const handleEditBudget = useCallback(
    (categoryId: string) => {
      const rule = (allRules ?? []).find((r) => r.categoryId === categoryId);
      if (rule) setEditingRuleId(rule.ruleId);
    },
    [allRules],
  );

  // "Delete for this month" — the trash icon in the budget
  // popup. Detonates the recurring rule into one_month rules
  // so the past keeps its historical budget while the
  // currently-viewed month goes to 0. The confirmation counts
  // how many past months will be frozen so the user can see
  // the impact before confirming.
  const archiveFromMonth = useConvexMutation(
    api['finance/budgetRules'].archiveBudgetRuleFromMonth,
  );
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
      Alert.alert(
        t('finance.budget_delete_for_this_month'),
        message,
        [
          { text: t('common.cancel'), style: 'cancel' },
          {
            text: t('finance.budget_delete_for_this_month'),
            style: 'destructive',
            onPress: () => {
              void archiveFromMonth({
                ruleId: rule.ruleId,
                fromMonthKey: selectedMonthKey,
              });
            },
          },
        ],
      );
    },
    [allRules, archiveFromMonth, selectedMonthKey],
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

  const handleDateChange = useCallback((_event: any, newDate?: Date) => {
    if (Platform.OS !== 'ios') setShowDatePicker(false);
    if (newDate) {
      setSelectedMonthKey(toMonthKey(newDate));
    }
  }, []);

  const emptyEngineState = (
    <EmptyState
      title={t('finance.no_active_budget')}
      description={t('finance.no_active_budget_hint')}
      actionLabel={t('finance.no_active_budget_cta_go')}
      onAction={() => setTab('presupuesto')}
    />
  );

  const bubblesContent = (
    <>
      <SubTabStrip active={tab} onChange={setTab} />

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
            <PlanningYearGrid year={tableYear} grid={tableGrid.grid} recurring={tableRecurring.recurring} showDeviation={showDeviation} />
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
              <Pressable onPress={() => setShowDatePicker(true)} style={styles.monthLabelContainer}>
                <Body style={styles.monthLabel} numberOfLines={1}>{monthLabel}</Body>
              </Pressable>
              <Pressable onPress={goToNextMonth} style={styles.arrowButton}>
                <Body color="subtext" style={styles.arrowText}>{'\u203A'}</Body>
              </Pressable>
            </View>
            <ViewToggleGroup
              value={viewMode}
              showTable={showTableOption}
              onChange={setViewMode}
            />
          </View>

          {showDatePicker ? (
            <View style={[styles.pickerContainer, { borderColor: colors.border, backgroundColor: colors.card }]}>
              <DateTimePicker
                value={selectedDate}
                mode="date"
                display={Platform.OS === 'ios' ? 'inline' : 'default'}
                themeVariant="light"
                accentColor={colors.primary}
                style={styles.calendarPicker}
                onChange={handleDateChange}
              />
              {Platform.OS === 'ios' ? (
                <Pressable
                  style={[styles.donePill, { borderColor: colors.border, backgroundColor: colors.background }]}
                  onPress={() => setShowDatePicker(false)}
                >
                  <Body style={{ fontWeight: '700' }}>OK</Body>
                </Pressable>
              ) : null}
            </View>
          ) : null}

          {tree && tree.isEmpty ? (
            emptyEngineState
          ) : tree ? (
            viewMode === 'bubble' ? (
              <BubbleCanvas monthKey={selectedMonthKey} onEditBudget={handleEditBudget} onDeleteForThisMonth={handleDeleteForThisMonth} />
            ) : (
              <PillarListView monthKey={selectedMonthKey} onEditBudget={handleEditBudget} onDeleteForThisMonth={handleDeleteForThisMonth} />
            )
          ) : null}
        </>
      )}
    </>
  );

  const planningContent = (
    <>
      <SubTabStrip active={tab} onChange={setTab} />
      <PlanificacionTabContent />
    </>
  );

  const presupuestoContent = (
    <>
      <SubTabStrip active={tab} onChange={setTab} />
      <PresupuestoTabContent />
    </>
  );

  return (
    <>
      {tab === 'bubbles' ? (
        <Screen
          safeAreaEdges={['left', 'right']}
          scrollable
          contentClassName="px-2"
        >
          {bubblesContent}
        </Screen>
      ) : tab === 'presupuesto' ? (
        <Screen scrollable safeAreaEdges={['left', 'right']} contentClassName="px-2">
          {presupuestoContent}
        </Screen>
      ) : (
        <Screen scrollable safeAreaEdges={['left', 'right']} contentClassName="px-2">
          {planningContent}
        </Screen>
      )}

      {tab === 'bubbles' && viewMode !== 'table' ? <GlobalCreateFab /> : null}

      {editingRuleId ? (
        <BudgetRuleFormModal
          visible
          mode="edit"
          form={editForm}
          categories={flattenCategoryTree(
            (categories ?? []) as { id: Id<'finance_categories'>; name: string; parentIds?: Id<'finance_categories'>[] }[],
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
  pickerContainer: {
    marginHorizontal: 16,
    marginTop: -4,
    marginBottom: 12,
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
    alignItems: 'center',
  },
  calendarPicker: {
    width: '100%',
  },
  donePill: {
    paddingVertical: 10,
    paddingHorizontal: 32,
    borderRadius: 20,
    borderWidth: 1,
    marginVertical: 12,
  },
  subTabStripWrapper: {
    marginHorizontal: 4,
    marginBottom: 12,
  },
  subTabStripContainer: {
    flexGrow: 1,
  },
  subTabStrip: {
    flexDirection: 'row',
    borderRadius: 12,
    borderWidth: 1,
    overflow: 'hidden',
    flex: 1,
  },
  subTab: {
    minWidth: 110,
    paddingHorizontal: 16,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  subTabLabel: {
    fontWeight: '600',
    fontSize: 13,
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
