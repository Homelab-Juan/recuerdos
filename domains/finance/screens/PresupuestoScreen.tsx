import { getLocale, t } from '@/i18n';
import { Body } from '@/ui/components';
import { Screen } from '@/ui/layout';
import { useTheme } from '@/ui/theme';
import { useViewer } from '@/hooks/useViewer';
import { useCachedQuery } from '@/hooks/useCachedQuery';
import { useCallback, useMemo, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { LayoutGrid, List } from 'lucide-react-native';

import {
  BudgetDetailModal,
  CategoryTransactionsModal,
  GlobalCreateFab,
  PillarBubbleView,
  PillarCategoryList,
  PillarListView,
} from '../components';
import { BudgetRuleFormModal } from '../components/create/BudgetRuleFormModal';
import { CuentasTabContent } from '../components/presupuesto/CuentasTabContent';
import { PlanificacionTabContent } from '../components/presupuesto/PlanificacionTabContent';
import {
  useEditBudgetRuleForm,
  usePillarBubbleView,
  usePresupuestoActiveTab,
  useVisibleAccounts,
} from '../hooks';
import { useFinanceScope } from '../hooks/useFinanceScope';
import { api, type Id } from '@/lib/convex/queries';
import type { PillarViewRow } from '../hooks/usePillarBubbleView';

function toMonthKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function formatMonthLabel(monthKey: string): string {
  const [y, m] = monthKey.split('-').map(Number);
  if (!Number.isFinite(y) || !Number.isFinite(m)) return monthKey;
  const locale = getLocale();
  const date = new Date(y, m - 1, 1);
  const monthName = new Intl.DateTimeFormat(locale, { month: 'long' }).format(date);
  if (locale === 'es') return `${monthName} de ${y}`;
  return `${monthName} ${y}`;
}

type ViewMode = 'bubble' | 'list';

function SubTabStrip({
  active,
  onChange,
}: {
  active: 'bubbles' | 'planning' | 'accounts';
  onChange: (next: 'bubbles' | 'planning' | 'accounts') => void;
}) {
  const { colors } = useTheme();
  const tabs: Array<{ key: 'bubbles' | 'planning' | 'accounts'; label: string }> = [
    { key: 'bubbles', label: t('finance.tab_bubbles') },
    { key: 'planning', label: t('finance.tab_planning') },
    { key: 'accounts', label: t('finance.tab_accounts') },
  ];
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={styles.subTabStripScroll}
      contentContainerStyle={styles.subTabStripContainer}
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
    </ScrollView>
  );
}

export function PresupuestoScreen() {
  const { colors } = useTheme();
  const viewer = useViewer();
  const currentUserId = viewer?._id ?? null;
  const [selectedMonthKey, setSelectedMonthKey] = useState(toMonthKey(new Date()));
  const newEngine = usePillarBubbleView(selectedMonthKey);
  const [viewMode, setViewMode] = useState<ViewMode>('bubble');
  const [categoryTxModal, setCategoryTxModal] = useState<{
    categoryId?: Id<'finance_categories'>;
    categoryName: string;
    kind?: string;
    accountType?: string;
  } | null>(null);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [detailRow, setDetailRow] = useState<PillarViewRow | null>(null);
  const [editingRuleId, setEditingRuleId] = useState<Id<'finance_budget_rules'> | null>(null);
  const [bubbleDrill, setBubbleDrill] = useState<
    | { kind: 'pillar'; pillar: 'income' | 'expense' | 'savings' | 'investment' }
    | {
        kind: 'parent';
        pillar: 'income' | 'expense' | 'savings' | 'investment';
        parentId: string;
        parentName: string;
        childCategoryIds: string[];
      }
    | null
  >(null);

  const { getScopeQueryParams } = useFinanceScope();
  const scopeQueryParams = useMemo(
    () => getScopeQueryParams(),
    [getScopeQueryParams],
  );
  const categories = useCachedQuery(
    api['finance/categories'].listCategories,
    scopeQueryParams,
  ) as { id: Id<'finance_categories'>; name: string; isLeaf: boolean }[] | undefined;

  const editForm = useEditBudgetRuleForm(editingRuleId);

  // Account-driven default sub-tab (Cuentas when 0 accounts).
  const { accounts: visibleAccounts, isLoading: accountsLoading } = useVisibleAccounts();
  const hasAccounts = (visibleAccounts ?? []).filter((a: any) => !a.isDeleted).length > 0;
  const { tab, setTab } = usePresupuestoActiveTab(hasAccounts);

  void currentUserId;
  void colors;

  const [ySel, mSel] = selectedMonthKey.split('-').map(Number);
  const selectedDate = useMemo(() => new Date(ySel, mSel - 1, 1), [ySel, mSel]);

  const monthLabel = useMemo(() => formatMonthLabel(selectedMonthKey), [selectedMonthKey]);

  const goToPrevMonth = useCallback(() => {
    const [y, m] = selectedMonthKey.split('-').map(Number);
    setSelectedMonthKey(toMonthKey(new Date(y, m - 2, 1)));
    setBubbleDrill(null);
  }, [selectedMonthKey]);

  const goToNextMonth = useCallback(() => {
    const [y, m] = selectedMonthKey.split('-').map(Number);
    setSelectedMonthKey(toMonthKey(new Date(y, m, 1)));
    setBubbleDrill(null);
  }, [selectedMonthKey]);

  const handleDateChange = useCallback((_event: any, newDate?: Date) => {
    if (Platform.OS !== 'ios') setShowDatePicker(false);
    if (newDate) {
      setSelectedMonthKey(toMonthKey(newDate));
      setBubbleDrill(null);
    }
  }, []);

  if (accountsLoading) {
    return (
      <Screen safeAreaEdges={['left', 'right']}>
        <View style={styles.loadingContainer}>
          <Body>{t('common.loading')}</Body>
        </View>
      </Screen>
    );
  }

  // Stash the engine view for use in nested callbacks (the optional
  // type doesn't survive the closure check below).
  const engineView = newEngine.view;

  const bubblesContent = (
    <>
      <SubTabStrip active={tab} onChange={setTab} />

      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <Body style={styles.headerTitle}>{t('finance.budget_title')}</Body>
        </View>
        <View style={styles.headerRight}>
          <TouchableOpacity
            onPress={() => {
              setBubbleDrill(null);
              setViewMode((m) => (m === 'bubble' ? 'list' : 'bubble'));
            }}
            style={[styles.viewToggle, { borderColor: colors.border, backgroundColor: colors.card }]}
            accessibilityLabel={viewMode === 'bubble' ? t('finance.budget_view_list') : t('finance.budget_view_bubble')}
          >
            {viewMode === 'bubble' ? (
              <List size={20} color={colors.text} />
            ) : (
              <LayoutGrid size={20} color={colors.text} />
            )}
          </TouchableOpacity>
        </View>
      </View>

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

      {newEngine.view ? (
        viewMode === 'bubble' ? (
          bubbleDrill ? (
            <PillarCategoryList
              pillar={bubbleDrill.pillar}
              rows={newEngine.view.rows}
              view={newEngine.view}
              onBack={() => {
                if (bubbleDrill.kind === 'parent') {
                  setBubbleDrill({ kind: 'pillar', pillar: bubbleDrill.pillar });
                } else {
                  setBubbleDrill(null);
                }
              }}
              onRowPress={(row) => {
                if (row.ruleId) {
                  setDetailRow(row);
                } else if (row.categoryId) {
                  setCategoryTxModal({
                    categoryId: row.categoryId,
                    categoryName: row.name,
                    kind: row.pillar === 'income' ? 'income' : 'expense',
                  });
                }
              }}
              parentFilter={
                bubbleDrill.kind === 'parent'
                  ? {
                      parentId: bubbleDrill.parentId,
                      childCategoryIds: bubbleDrill.childCategoryIds,
                    }
                  : undefined
              }
              parentFilterName={
                bubbleDrill.kind === 'parent' ? bubbleDrill.parentName : undefined
              }
            />
          ) : (
            <PillarBubbleView
              view={engineView!}
              onCenterPress={() => {
                setBubbleDrill({ kind: 'pillar', pillar: 'income' });
              }}
              onContainerPress={(p) => {
                setBubbleDrill({ kind: 'pillar', pillar: p });
              }}
              onRowPress={(row) => {
                // Parent rows (engine-emitted isContainer rows whose id
                // starts with __parent__::) drill into the parent's
                // children. Other rule rows open the detail modal.
                if (
                  row.isContainer &&
                  row.id.startsWith('__parent__::') &&
                  row.categoryId
                ) {
                  const childIds = engineView!.rows
                    .filter(
                      (rr) =>
                        !rr.isContainer &&
                        rr.pillar === row.pillar &&
                        rr.categoryId !== undefined,
                    )
                    .map((rr) => rr.categoryId!);
                  setBubbleDrill({
                    kind: 'parent',
                    pillar: row.pillar,
                    parentId: row.categoryId,
                    parentName: row.name,
                    childCategoryIds: childIds,
                  });
                  return;
                }
                if (row.ruleId) {
                  setDetailRow(row);
                } else if (row.categoryId) {
                  setCategoryTxModal({
                    categoryId: row.categoryId,
                    categoryName: row.name,
                    kind: row.pillar === 'income' ? 'income' : 'expense',
                  });
                }
              }}
            />
          )
        ) : (
          <PillarListView
            view={newEngine.view}
            onRowPress={(row) => {
              if (row.ruleId) {
                setDetailRow(row);
              } else if (row.categoryId) {
                setCategoryTxModal({
                  categoryId: row.categoryId,
                  categoryName: row.name,
                  kind: row.pillar === 'income' ? 'income' : 'expense',
                });
              }
            }}
          />
        )
      ) : null}
    </>
  );

  const planningContent = (
    <>
      <SubTabStrip active={tab} onChange={setTab} />
      <PlanificacionTabContent />
    </>
  );

  const accountsContent = (
    <>
      <SubTabStrip active={tab} onChange={setTab} />
      <CuentasTabContent />
    </>
  );

  return (
    <>
      {tab === 'bubbles' ? (
        <Screen
          safeAreaEdges={['left', 'right']}
          scrollable={viewMode === 'list'}
        >
          {bubblesContent}
        </Screen>
      ) : (
        <Screen scrollable safeAreaEdges={['left', 'right']}>
          {tab === 'planning' ? planningContent : accountsContent}
        </Screen>
      )}

      {tab === 'bubbles' ? <GlobalCreateFab /> : null}

      {categoryTxModal && (
        <CategoryTransactionsModal
          visible
          onClose={() => setCategoryTxModal(null)}
          categoryId={categoryTxModal.categoryId}
          categoryName={categoryTxModal.categoryName}
          monthKey={selectedMonthKey}
          kind={categoryTxModal.kind}
          accountType={categoryTxModal.accountType}
        />
      )}

      <BudgetDetailModal
        visible={detailRow !== null}
        row={detailRow}
        monthKey={selectedMonthKey}
        onClose={() => setDetailRow(null)}
        onEdit={() => {
          if (detailRow?.ruleId) {
            setEditingRuleId(detailRow.ruleId);
            setDetailRow(null);
          }
        }}
        onViewTransactions={() => {
          if (detailRow?.categoryId) {
            setCategoryTxModal({
              categoryId: detailRow.categoryId,
              categoryName: detailRow.name,
              kind: detailRow.pillar === 'income' ? 'income' : 'expense',
            });
            setDetailRow(null);
          }
        }}
      />

      {editingRuleId ? (
        <BudgetRuleFormModal
          visible
          mode="edit"
          form={editForm}
          categories={(categories ?? [])
            .filter((c) => c.isLeaf)
            .map((c) => ({ id: c.id, name: c.name }))}
          onClose={() => setEditingRuleId(null)}
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  headerLeft: {
    flex: 1,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  headerTitle: {
    fontWeight: '700',
    fontSize: 18,
  },
  viewToggle: {
    width: 36,
    height: 36,
    borderRadius: 8,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  monthPicker: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    borderRadius: 20,
    borderWidth: 1,
    marginHorizontal: 16,
    marginBottom: 12,
  },
  arrowButton: {
    width: 40,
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
  subTabStripScroll: {
    marginHorizontal: 16,
    marginBottom: 12,
    maxHeight: 46,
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
    flex: 1,
    minWidth: 100,
    paddingHorizontal: 12,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  subTabLabel: {
    fontWeight: '600',
    fontSize: 13,
  },
});
