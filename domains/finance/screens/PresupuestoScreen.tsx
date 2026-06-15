import { getLocale, t } from '@/i18n';
import { Body, EmptyState } from '@/ui/components';
import { Screen } from '@/ui/layout';
import { useTheme } from '@/ui/theme';
import { useViewer } from '@/hooks/useViewer';
import { useCallback, useMemo, useState } from 'react';
import { Platform, Pressable, StyleSheet, TouchableOpacity, View } from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { LayoutGrid, List, Sparkles, Sparkle } from 'lucide-react-native';

import {
  BubbleChart,
  CategoryTransactionsModal,
  GlobalCreateFab,
  PillarBubbleView,
  PillarListView,
} from '../components';
import { CategoryList, type CategoryListRow } from '../components/CategoryList';
import { CategoryFormModal, ShareCategoryModal } from '../components/forms';
import { CuentasTabContent } from '../components/presupuesto/CuentasTabContent';
import { PlanificacionTabContent } from '../components/presupuesto/PlanificacionTabContent';
import {
  useBudgetFeatureFlag,
  useCategoryForm,
  usePillarBubbleView,
  usePresupuestoActiveTab,
  usePresupuestoData,
  useVisibleAccounts,
  INCOME_NODE_ID,
  SAVINGS_NODE_ID,
  INVESTMENTS_NODE_ID,
} from '../hooks';
import type { Id } from '@/lib/convex/queries';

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
  );
}

export function PresupuestoScreen() {
  const { colors } = useTheme();
  const viewer = useViewer();
  const currentUserId = viewer?._id ?? null;
  const [selectedMonthKey, setSelectedMonthKey] = useState(toMonthKey(new Date()));
  const presupuesto = usePresupuestoData(selectedMonthKey);
  const newEngine = usePillarBubbleView(selectedMonthKey);
  const { enabled: engineEnabled, toggle: toggleEngine } = useBudgetFeatureFlag();
  const [viewMode, setViewMode] = useState<ViewMode>('bubble');
  const categoryForm = useCategoryForm(currentUserId);
  const [showCategoryModal, setShowCategoryModal] = useState(false);
  const [shareCategoryTarget, setShareCategoryTarget] = useState<CategoryListRow | null>(null);
  const [categoryTxModal, setCategoryTxModal] = useState<{
    categoryId?: Id<'finance_categories'>;
    categoryName: string;
    kind?: string;
    accountType?: string;
  } | null>(null);
  const [showDatePicker, setShowDatePicker] = useState(false);

  // Account-driven default sub-tab (Cuentas when 0 accounts).
  const { accounts: visibleAccounts, isLoading: accountsLoading } = useVisibleAccounts();
  const hasAccounts = (visibleAccounts ?? []).filter((a: any) => !a.isDeleted).length > 0;
  const { tab, setTab } = usePresupuestoActiveTab(hasAccounts);

  const categoryRows: CategoryListRow[] = (presupuesto.categories ?? []).map((cat: any) => ({
    id: cat.id ?? cat._id,
    name: cat.name,
    parentIds: cat.parentIds,
    color: cat.color,
    icon: cat.icon,
    isLeaf: cat.isLeaf,
    userId: cat.userId,
    monthlyBudget: cat.monthlyBudget,
  }));

  const openCategoryModal = () => {
    categoryForm.resetForm();
    setShowCategoryModal(true);
  };

  const openEditCategoryModal = (category: CategoryListRow) => {
    categoryForm.loadForEditing({
      categoryId: category.id as Id<'finance_categories'>,
      name: category.name,
      color: category.color,
      parentIds: category.parentIds as Id<'finance_categories'>[] | undefined,
      monthlyBudget: category.monthlyBudget,
      userId: category.userId as Id<'users'> | undefined,
    });
    setShowCategoryModal(true);
  };

  const openShareCategoryModal = (category: CategoryListRow) => {
    setShareCategoryTarget(category);
  };

  const [ySel, mSel] = selectedMonthKey.split('-').map(Number);
  const selectedDate = useMemo(() => new Date(ySel, mSel - 1, 1), [ySel, mSel]);

  const monthLabel = useMemo(() => formatMonthLabel(selectedMonthKey), [selectedMonthKey]);

  const goToPrevMonth = useCallback(() => {
    const [y, m] = selectedMonthKey.split('-').map(Number);
    setSelectedMonthKey(toMonthKey(new Date(y, m - 2, 1)));
  }, [selectedMonthKey]);

  const goToNextMonth = useCallback(() => {
    const [y, m] = selectedMonthKey.split('-').map(Number);
    setSelectedMonthKey(toMonthKey(new Date(y, m, 1)));
  }, [selectedMonthKey]);

  const handleDateChange = useCallback((_event: any, newDate?: Date) => {
    if (Platform.OS !== 'ios') setShowDatePicker(false);
    if (newDate) {
      setSelectedMonthKey(toMonthKey(newDate));
    }
  }, []);

  const handleLeafPress = (nodeId: string) => {
    if (nodeId === INCOME_NODE_ID) {
      const name = presupuesto.currentLevel.center.name;
      const label = name.startsWith('finance.') ? t(name as any) : name;
      setCategoryTxModal({ categoryName: label, kind: 'income' });
      return;
    }
    if (nodeId === SAVINGS_NODE_ID) {
      setCategoryTxModal({ categoryName: t('finance.budget_savings'), kind: 'expense', accountType: 'savings' });
      return;
    }
    if (nodeId === INVESTMENTS_NODE_ID) {
      setCategoryTxModal({ categoryName: t('finance.budget_investments'), kind: 'expense', accountType: 'investment' });
      return;
    }

    const levelFilter = presupuesto.currentLevel.accountTypeFilter;
    const effectiveKind = levelFilter === 'income' ? 'income' : 'expense';
    const effectiveAccountType = levelFilter === 'income' ? undefined : (levelFilter || 'expense');

    const cat = categoryRows.find((c) => c.id === nodeId);
    if (cat) {
      setCategoryTxModal({
        categoryId: cat.id as Id<'finance_categories'>,
        categoryName: cat.name,
        kind: effectiveKind,
        accountType: effectiveAccountType,
      });
      return;
    }
    const node = presupuesto.currentLevel.peripheral.find((n) => n.id === nodeId);
    if (node?.categoryId) {
      setCategoryTxModal({
        categoryId: node.categoryId,
        categoryName: node.name,
        kind: effectiveKind,
        accountType: effectiveAccountType,
      });
    }
  };

  if (presupuesto.isLoading || accountsLoading) {
    return (
      <Screen scrollable safeAreaEdges={['left', 'right']}>
        <View style={styles.loadingContainer}>
          <Body>{t('common.loading')}</Body>
        </View>
      </Screen>
    );
  }

  const hasData = presupuesto.currentLevel.peripheral.length > 0 || presupuesto.rootLevel.peripheral.length > 0;
  const currentLevel = presupuesto.currentLevel;

  return (
    <>
      <Screen scrollable={tab === 'bubbles'} safeAreaEdges={['left', 'right']}>
        {tab === 'bubbles' ? (
          <>
            <View style={styles.header}>
              <View style={styles.headerLeft}>
                <Body style={styles.headerTitle}>{t('finance.budget_title')}</Body>
              </View>
              <View style={styles.headerRight}>
                <TouchableOpacity
                  onPress={toggleEngine}
                  style={[
                    styles.engineToggle,
                    {
                      borderColor: engineEnabled ? colors.primary : colors.border,
                      backgroundColor: engineEnabled
                        ? (colors.primarySoft ?? colors.card)
                        : colors.card,
                    },
                  ]}
                  accessibilityLabel={
                    engineEnabled
                      ? 'Desactivar motor de metas'
                      : 'Activar motor de metas'
                  }
                >
                  {engineEnabled ? (
                    <Sparkles size={16} color={colors.primary} />
                  ) : (
                    <Sparkle size={16} color={colors.subtext} />
                  )}
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => setViewMode((m) => (m === 'bubble' ? 'list' : 'bubble'))}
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

            <SubTabStrip active={tab} onChange={setTab} />

            {engineEnabled && newEngine.view ? (
              viewMode === 'bubble' ? (
                <PillarBubbleView
                  view={newEngine.view}
                  onRowPress={(row) => {
                    if (row.categoryId) {
                      setCategoryTxModal({
                        categoryId: row.categoryId,
                        categoryName: row.name,
                        kind: row.pillar === 'income' ? 'income' : 'expense',
                      });
                    }
                  }}
                />
              ) : (
                <PillarListView
                  view={newEngine.view}
                  onRowPress={(row) => {
                    if (row.categoryId) {
                      setCategoryTxModal({
                        categoryId: row.categoryId,
                        categoryName: row.name,
                        kind: row.pillar === 'income' ? 'income' : 'expense',
                      });
                    }
                  }}
                />
              )
            ) : viewMode === 'bubble' ? (
              hasData ? (
                <BubbleChart
                  level={currentLevel}
                  onNavigateTo={presupuesto.navigateTo}
                  onNavigateBack={presupuesto.navigateBack}
                  canNavigateBack={presupuesto.canNavigateBack}
                  onLeafPress={handleLeafPress}
                />
              ) : (
                <View style={styles.emptyContainer}>
                  <EmptyState
                    title={t('finance.budget_no_data')}
                    actionLabel={t('finance.add_category')}
                    onAction={openCategoryModal}
                  />
                </View>
              )
            ) : (
              <CategoryList
                categories={categoryRows}
                currentUserId={currentUserId}
                onEdit={openEditCategoryModal}
                onShare={openShareCategoryModal}
                onAddCategory={openCategoryModal}
              />
            )}
          </>
        ) : null}

        {tab === 'planning' ? (
          <View>
            <SubTabStrip active={tab} onChange={setTab} />
            <PlanificacionTabContent />
          </View>
        ) : null}

        {tab === 'accounts' ? (
          <View>
            <SubTabStrip active={tab} onChange={setTab} />
            <CuentasTabContent />
          </View>
        ) : null}
      </Screen>

      {tab === 'bubbles' ? <GlobalCreateFab /> : null}

      <CategoryFormModal
        visible={showCategoryModal}
        onClose={() => setShowCategoryModal(false)}
        form={categoryForm}
        parentOptions={categoryRows.map((category) => ({
          id: category.id as Id<'finance_categories'>,
          name: category.name,
          parentIds: category.parentIds as Id<'finance_categories'>[] | undefined,
        }))}
        onEditSubcategory={(categoryId: Id<'finance_categories'>) => {
          const cat = categoryRows.find((c) => c.id === categoryId);
          if (cat) openEditCategoryModal(cat);
        }}
        onAddSubcategory={() => {
          categoryForm.resetForm();
          if (categoryForm.isEditing) {
            categoryForm.setParentIds([categoryForm.editingCategoryId as Id<'finance_categories'>]);
          }
          setShowCategoryModal(true);
        }}
      />
      <ShareCategoryModal
        visible={shareCategoryTarget !== null}
        onClose={() => setShareCategoryTarget(null)}
        category={shareCategoryTarget ? { id: shareCategoryTarget.id as Id<'finance_categories'>, name: shareCategoryTarget.name } : null}
      />
      {categoryTxModal && (
        <CategoryTransactionsModal
          visible
          onClose={() => setCategoryTxModal(null)}
          categoryId={categoryTxModal.categoryId}
          categoryName={categoryTxModal.categoryName}
          monthKey={presupuesto.monthKey}
          kind={categoryTxModal.kind}
          accountType={categoryTxModal.accountType}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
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
  engineToggle: {
    width: 36,
    height: 36,
    borderRadius: 8,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 8,
  },
  emptyContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingVertical: 32,
  },
  subTabStrip: {
    flexDirection: 'row',
    marginHorizontal: 16,
    marginBottom: 12,
    borderRadius: 12,
    borderWidth: 1,
    overflow: 'hidden',
  },
  subTab: {
    flex: 1,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  subTabLabel: {
    fontWeight: '600',
    fontSize: 13,
  },
});
