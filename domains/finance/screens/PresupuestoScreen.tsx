import { t } from '@/i18n';
import { Body, EmptyState } from '@/ui/components';
import { Screen } from '@/ui/layout';
import { useTheme } from '@/ui/theme';
import { useViewer } from '@/hooks/useViewer';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, StyleSheet, TouchableOpacity, View } from 'react-native';
import { LayoutGrid, List } from 'lucide-react-native';

import { BubbleChart, CategoryTransactionsModal } from '../components';
import { CategoryList, type CategoryListRow } from '../components/CategoryList';
import { CategoryFormModal, ShareCategoryModal } from '../components/forms';
import { useCategoryForm, usePresupuestoData } from '../hooks';
import { formatFinanceMonthLabel } from '../utils';
import type { FinanceCategoryType } from '../types/finance.types';
import type { Id } from '@/lib/convex/queries';

function toMonthKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

type ViewMode = 'bubble' | 'list';

export function PresupuestoScreen() {
  const { colors } = useTheme();
  const viewer = useViewer();
  const currentUserId = viewer?._id ?? null;
  const [selectedMonthKey, setSelectedMonthKey] = useState(toMonthKey(new Date()));
  const presupuesto = usePresupuestoData(selectedMonthKey);
  const [viewMode, setViewMode] = useState<ViewMode>('bubble');
  const categoryForm = useCategoryForm();
  const [showCategoryModal, setShowCategoryModal] = useState(false);
  const [shareCategoryTarget, setShareCategoryTarget] = useState<CategoryListRow | null>(null);
  const [categoryTxModal, setCategoryTxModal] = useState<{ categoryId: Id<'finance_categories'>; categoryName: string } | null>(null);

  const categoryRows: CategoryListRow[] = (presupuesto.categories ?? []).map((cat: any) => ({
    id: cat.id ?? cat._id,
    name: cat.name,
    type: cat.type as FinanceCategoryType,
    parentId: cat.parentId,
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
      type: category.type,
      parentId: category.parentId as Id<'finance_categories'> | undefined,
      color: category.color,
      icon: category.icon,
      monthlyBudget: category.monthlyBudget,
      userId: category.userId as Id<'users'> | undefined,
    });
    setShowCategoryModal(true);
  };

  const openShareCategoryModal = (category: CategoryListRow) => {
    setShareCategoryTarget(category);
  };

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

  const handleLeafPress = (nodeId: string) => {
    const cat = categoryRows.find((c) => c.id === nodeId);
    if (cat) {
      setCategoryTxModal({ categoryId: cat.id as Id<'finance_categories'>, categoryName: cat.name });
    }
  };

  if (presupuesto.isLoading) {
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
      <Screen scrollable={viewMode === 'list'} safeAreaEdges={['left', 'right']}>
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            <Body style={styles.headerTitle}>{t('finance.budget_title')}</Body>
          </View>
          <View style={styles.headerRight}>
            <TouchableOpacity
              onPress={() => setViewMode((m) => m === 'bubble' ? 'list' : 'bubble')}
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
            <Body color="subtext" style={styles.arrowText}>{'\u00AB'}</Body>
          </Pressable>
          <Body style={styles.monthLabel}>{monthLabel}</Body>
          <Pressable onPress={goToNextMonth} style={styles.arrowButton}>
            <Body color="subtext" style={styles.arrowText}>{'\u00BB'}</Body>
          </Pressable>
        </View>

        {viewMode === 'bubble' ? (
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
      </Screen>

      <CategoryFormModal
        visible={showCategoryModal}
        onClose={() => setShowCategoryModal(false)}
        form={categoryForm}
        parentOptions={categoryRows.map((category) => ({
          id: category.id as Id<'finance_categories'>,
          name: category.name,
          type: category.type,
          parentId: category.parentId as Id<'finance_categories'> | undefined,
        }))}
        onEditSubcategory={(categoryId: Id<'finance_categories'>) => {
          const cat = categoryRows.find((c) => c.id === categoryId);
          if (cat) openEditCategoryModal(cat);
        }}
        onAddSubcategory={() => {
          categoryForm.resetForm();
          if (categoryForm.isEditing) {
            categoryForm.setParentId(categoryForm.editingCategoryId as Id<'finance_categories'>);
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
    gap: 2,
    paddingVertical: 6,
    paddingHorizontal: 4,
    borderRadius: 20,
    borderWidth: 1,
    marginHorizontal: 16,
    marginBottom: 12,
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
  emptyContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingVertical: 32,
  },
});