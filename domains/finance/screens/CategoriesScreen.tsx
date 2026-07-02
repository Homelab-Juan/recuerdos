import { useViewer } from '@/shared/hooks/useViewer';
import { t } from '@/i18n';
import { Body } from '@/shared/ui/components';
import { Screen } from '@/shared/ui/layout';
import { useMemo, useState } from 'react';
import { View } from 'react-native';

import type { Id } from '@/lib/convex/queries';
import { CategoryList, type CategoryListRow } from '../components/CategoryList';
import { CategoryFormModal, ShareCategoryModal } from '../components/forms';
import { useCategoryForm, useFinancePlanningData } from '../hooks';
import { flattenCategoryTree } from '../utils/categoryTree';

export function CategoriesScreen() {
  const { isLoading, categories } = useFinancePlanningData();
  const viewer = useViewer();
  const currentUserId = viewer?._id ?? null;
  const [showCategoryModal, setShowCategoryModal] = useState(false);
  const [shareCategoryTarget, setShareCategoryTarget] = useState<CategoryListRow | null>(null);
  const categoryForm = useCategoryForm(currentUserId);

  const categoryRows: CategoryListRow[] = (categories ?? []).map((cat: any) => ({
    id: cat.id,
    name: cat.name,
    parentIds: cat.parentIds,
    color: cat.color,
    icon: cat.icon,
    isLeaf: cat.isLeaf,
    userId: cat.userId,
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
      userId: category.userId as Id<'users'> | undefined,
    });
    setShowCategoryModal(true);
  };

  // Subcategory tap: re-target the same modal to the child instead of
  // closing and reopening. The form hook swaps `editingCategoryId` and
  // the modal re-renders with the child's data (title flips to "Editar"
  // or "Categoría compartida" depending on ownership, the subcategory
  // list recomputes to the child's own children, etc.).
  const openEditSubcategory = (subcategoryId: Id<'finance_categories'>) => {
    const sub = categoryRows.find((c) => c.id === subcategoryId);
    if (!sub) return;
    openEditCategoryModal(sub);
  };

  const parentOptions = useMemo(() => {
    if (!categories) return [];
    const raw = categories.map((cat: any) => ({
      id: cat.id as Id<'finance_categories'>,
      name: cat.name,
      parentIds: cat.parentIds as Id<'finance_categories'>[] | undefined,
      color: cat.color as string | undefined,
    }));
    return flattenCategoryTree(raw);
  }, [categories]);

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
        parentOptions={parentOptions}
        onEditSubcategory={openEditSubcategory}
      />
      <ShareCategoryModal
        visible={shareCategoryTarget !== null}
        onClose={() => setShareCategoryTarget(null)}
        category={shareCategoryTarget ? { id: shareCategoryTarget.id as Id<'finance_categories'>, name: shareCategoryTarget.name } : null}
      />
    </>
  );
}
