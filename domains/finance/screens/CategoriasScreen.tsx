import { useViewer } from '@/hooks/useViewer';
import { t } from '@/i18n';
import { Body } from '@/ui/components';
import { Screen } from '@/ui/layout';
import { useState } from 'react';
import { View } from 'react-native';

import type { Id } from '@/lib/convex/queries';
import { CategoryList, type CategoryListRow } from '../components/CategoryList';
import { CategoryFormModal, ShareCategoryModal } from '../components/forms';
import { useCategoryForm, useFinancePlanningData } from '../hooks';
import type { FinanceCategoryType } from '../types/finance.types';

export function CategoriasScreen() {
  const { isLoading, categories } = useFinancePlanningData();
  const viewer = useViewer();
  const currentUserId = viewer?._id ?? null;
  const [showCategoryModal, setShowCategoryModal] = useState(false);
  const [shareCategoryTarget, setShareCategoryTarget] = useState<CategoryListRow | null>(null);
  const categoryForm = useCategoryForm();

  const categoryRows: CategoryListRow[] = (categories ?? []).map((cat: any) => ({
    id: cat.id,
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

  if (isLoading) {
    return (
      <Screen scrollable keyboardAware bottomOffset={79} safeAreaEdges={['left', 'right']}>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <Body>{t('common.loading')}</Body>
        </View>
      </Screen>
    );
  }

  return (
    <>
      <Screen scrollable keyboardAware bottomOffset={79} safeAreaEdges={['left', 'right']}>
        <CategoryList
          categories={categoryRows}
          currentUserId={currentUserId}
          onEdit={openEditCategoryModal}
          onShare={openShareCategoryModal}
          onAddCategory={openCategoryModal}
        />

        <View style={{ height: 24 }} />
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
      />
      <ShareCategoryModal
        visible={shareCategoryTarget !== null}
        onClose={() => setShareCategoryTarget(null)}
        category={shareCategoryTarget ? { id: shareCategoryTarget.id as Id<'finance_categories'>, name: shareCategoryTarget.name } : null}
      />
    </>
  );
}
