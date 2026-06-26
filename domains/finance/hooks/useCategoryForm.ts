import { useCallback, useState } from 'react';

import { useConvexMutation } from '@/lib/convex/mutations';
import { api, type Id } from '@/lib/convex/queries';

// TODO(data-model): migrate parentIds: Id[] → parentId?: Id<"finance_categories">.
// See follow-up ticket (full call-site list in
// docs/implementation/finance-sheet-redesign.md §5). The business rule is
// "one parent per category"; the array is incidental. Until the migration
// lands, the editor constrains parentIds to length ≤ 1 via the UI, and the
// CategoryFormModal binds a single-select ChipGroup to parentIds[0].
//
// Call sites that need to change in the migration:
// - convex/schema.ts (finance_categories table)
// - convex/finance/categories.ts (mutations + readCategoryData + wouldCreateCycle)
// - convex/finance/visibility.ts (defensive parentIds iteration)
// - convex/finance/sharedVisibility.ts (listCategoriesByParentId filter)
// - convex/finance/shareTraversal.ts (listCategoriesByParentId filter)
// - convex/finance/transactionHelpers.ts (isLeafCategory)
// - convex/finance/dashboard.ts (defensive parentIds iteration)
// - convex/finance/presupuestoEngine.ts (already collapses to [0])
// - convex/finance/migrateToGoals.ts (seed path)
// - convex/finance/migrations.ts (historical context; was parentId → parentIds[])
// - domains/finance/hooks/useCategoryForm.ts (this file; remove TODO + array type)
// - domains/finance/components/forms/CategoryFormModal.tsx (drop the [0] shim)
// - domains/finance/components/transactions/CategoryTransactionsModal.tsx (descendant BFS)

type CategoryFormData = {
  categoryId: Id<'finance_categories'>;
  name: string;
  parentIds?: Id<'finance_categories'>[];
  color?: string;
  userId?: Id<'users'>;
};

export type UseCategoryFormReturn = {
  name: string;
  setName: (value: string) => void;
  parentIds: Id<'finance_categories'>[];
  setParentIds: (value: Id<'finance_categories'>[]) => void;
  color: string | undefined;
  setColor: (value: string | undefined) => void;
  error: string | null;
  isSubmitting: boolean;
  isDeleting: boolean;
  isEditing: boolean;
  isOwned: boolean;
  editingCategoryId: Id<'finance_categories'> | null;
  resetForm: () => void;
  loadForEditing: (category: CategoryFormData) => void;
  handleSubmit: () => Promise<{ id: Id<'finance_categories'> } | false | null>;
  handleDelete: () => Promise<boolean>;
};

const INITIAL_STATE = {
  name: '',
  parentIds: [] as Id<'finance_categories'>[],
  color: undefined as string | undefined,
};

export function useCategoryForm(currentUserId?: Id<'users'> | null): UseCategoryFormReturn {
  const createCategoryMutation = useConvexMutation(api['finance/categories'].createCategory);
  const updateCategoryMutation = useConvexMutation(api['finance/categories'].updateCategory);
  const deleteCategoryMutation = useConvexMutation(api['finance/categories'].deleteCategory);
  const [name, setName] = useState(INITIAL_STATE.name);
  const [parentIds, setParentIds] = useState<Id<'finance_categories'>[]>(INITIAL_STATE.parentIds);
  const [color, setColor] = useState<string | undefined>(INITIAL_STATE.color);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [editingCategoryId, setEditingCategoryId] = useState<Id<'finance_categories'> | null>(null);
  const [editingCategoryOwnerId, setEditingCategoryOwnerId] = useState<Id<'users'> | null>(null);

  const resetForm = useCallback(() => {
    setName(INITIAL_STATE.name);
    setParentIds(INITIAL_STATE.parentIds);
    setColor(INITIAL_STATE.color);
    setEditingCategoryId(null);
    setEditingCategoryOwnerId(null);
    setError(null);
  }, []);

  const loadForEditing = useCallback((category: CategoryFormData) => {
    setName(category.name);
    setParentIds(category.parentIds ?? []);
    setColor(category.color);
    setEditingCategoryId(category.categoryId);
    setEditingCategoryOwnerId(category.userId ?? null);
    setError(null);
  }, []);

  const isEditing = editingCategoryId !== null;
  const isOwned = !editingCategoryOwnerId || editingCategoryOwnerId === currentUserId;

  const handleSubmit = useCallback(async () => {
    if (!name.trim()) {
      setError('El nombre es obligatorio');
      return false;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      if (editingCategoryId) {
        await updateCategoryMutation({
          categoryId: editingCategoryId,
          name: name.trim(),
          parentIds: parentIds.length > 0 ? parentIds : null,
          color: color ?? null,
        });
        resetForm();
        return { id: editingCategoryId };
      }

      const result = await createCategoryMutation({
        name: name.trim(),
        ...(parentIds.length > 0 ? { parentIds } : {}),
        ...(color ? { color } : {}),
      }) as { id: Id<'finance_categories'> };
      resetForm();
      return result;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar la categoría');
      return null;
    } finally {
      setIsSubmitting(false);
    }
  }, [createCategoryMutation, editingCategoryId, name, parentIds, color, resetForm, updateCategoryMutation]);

  const handleDelete = useCallback(async () => {
    if (!editingCategoryId) return false;
    setIsDeleting(true);
    setError(null);
    try {
      await deleteCategoryMutation({ categoryId: editingCategoryId });
      resetForm();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo eliminar la categoría');
      return false;
    } finally {
      setIsDeleting(false);
    }
  }, [deleteCategoryMutation, editingCategoryId, resetForm]);

  return {
    name,
    setName,
    parentIds,
    setParentIds,
    color,
    setColor,
    error,
    isSubmitting,
    isDeleting,
    isEditing,
    isOwned,
    editingCategoryId,
    resetForm,
    loadForEditing,
    handleSubmit,
    handleDelete,
  };
}
