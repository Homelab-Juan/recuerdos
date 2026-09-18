import { useViewer } from '@/lib/auth';
import { t } from '@/i18n';
import { Body, Input } from '@/shared/ui/components';
import { Screen } from '@/shared/ui/layout';
import { useWideLayout } from '@/shared/hooks';
import { useMemo, useState } from 'react';
import { View } from 'react-native';

import type { CategoryId } from '@/lib/types/branded';
import { CategoryList, type CategoryListRow } from '../components/CategoryList';
import { CategoryFormModal, ShareCategoryModal } from '../components/forms';
import { useCategoryForm, useCategoriesView } from '../hooks';
import { flattenCategoryTree } from '../utils/categoryTree';

export function CategoriesScreen() {
  const view = useCategoriesView();
  const viewer = useViewer();
  const currentUserId = viewer?._id ?? null;
  const wide = useWideLayout();
  const [showCategoryModal, setShowCategoryModal] = useState(false);
  const [shareCategoryTarget, setShareCategoryTarget] = useState<CategoryListRow | null>(null);
  const [query, setQuery] = useState('');
  const categoryForm = useCategoryForm();

  const categoryRows: CategoryListRow[] = view.rows.map((cat) => ({
    id: cat.id,
    name: cat.name,
    parentIds: cat.parentIds,
    color: cat.color,
    icon: cat.icon,
    isLeaf: cat.isLeaf,
    budget: cat.budget,
    actual: cat.actual,
  }));

  const openCategoryModal = () => {
    categoryForm.resetForm();
    setShowCategoryModal(true);
  };

  const openEditCategoryModal = (category: CategoryListRow) => {
    categoryForm.loadForEditing({
      categoryId: category.id as CategoryId,
      name: category.name,
      color: category.color,
      parentIds: category.parentIds as CategoryId[] | undefined,
    });
    setShowCategoryModal(true);
  };

  // Subcategory tap: re-target the same modal to the child instead of
  // closing and reopening. The form hook swaps `editingCategoryId` and
  // the modal re-renders with the child's data (title flips to "Editar"
  // or "Categoría compartida" depending on ownership, the subcategory
  // list recomputes to the child's own children, etc.).
  const openEditSubcategory = (subcategoryId: CategoryId) => {
    const sub = categoryRows.find((c) => c.id === subcategoryId);
    if (!sub) return;
    openEditCategoryModal(sub);
  };

  const parentOptions = useMemo(() => {
    const raw = view.rows.map((cat) => ({
      id: cat.id as CategoryId,
      name: cat.name,
      parentIds: cat.parentIds as CategoryId[] | undefined,
      color: cat.color as string | undefined,
    }));
    return flattenCategoryTree(raw);
  }, [view.rows]);

  const openShareCategoryModal = (category: CategoryListRow) => {
    setShareCategoryTarget(category);
  };

  if (view.isLoading) {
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
        {!wide ? (
          <View style={{ paddingHorizontal: 20, marginBottom: 10 }}>
            <Input
              label={t('finance.category_search')}
              placeholder={t('finance.category_search')}
              value={query}
              onChangeText={setQuery}
            />
          </View>
        ) : null}

        <CategoryList
          categories={categoryRows}
          currentUserId={currentUserId}
          onEdit={openEditCategoryModal}
          onShare={openShareCategoryModal}
          onAddCategory={openCategoryModal}
          query={query}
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
        category={shareCategoryTarget ? { id: shareCategoryTarget.id, name: shareCategoryTarget.name } : null}
      />
    </>
  );
}
