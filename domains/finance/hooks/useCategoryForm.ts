import { useCallback, useState } from 'react';

import { useConvexMutation } from '@/lib/convex/mutations';
import { api, type Id } from '@/lib/convex/queries';

type CategoryFormData = {
  categoryId: Id<'finance_categories'>;
  name: string;
  parentIds?: Id<'finance_categories'>[];
  monthlyBudget?: number;
  color?: string;
  userId?: Id<'users'>;
};

export type UseCategoryFormReturn = {
  name: string;
  setName: (value: string) => void;
  parentIds: Id<'finance_categories'>[];
  setParentIds: (value: Id<'finance_categories'>[]) => void;
  monthlyBudget: string;
  setMonthlyBudget: (value: string) => void;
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
  handleSubmit: () => Promise<boolean>;
  handleDelete: () => Promise<boolean>;
};

const INITIAL_STATE = {
  name: '',
  parentIds: [] as Id<'finance_categories'>[],
  monthlyBudget: '',
  color: undefined as string | undefined,
};

export function useCategoryForm(currentUserId?: Id<'users'> | null): UseCategoryFormReturn {
  const createCategoryMutation = useConvexMutation(api['finance/categories'].createCategory);
  const updateCategoryMutation = useConvexMutation(api['finance/categories'].updateCategory);
  const deleteCategoryMutation = useConvexMutation(api['finance/categories'].deleteCategory);
  const [name, setName] = useState(INITIAL_STATE.name);
  const [parentIds, setParentIds] = useState<Id<'finance_categories'>[]>(INITIAL_STATE.parentIds);
  const [monthlyBudget, setMonthlyBudget] = useState(INITIAL_STATE.monthlyBudget);
  const [color, setColor] = useState<string | undefined>(INITIAL_STATE.color);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [editingCategoryId, setEditingCategoryId] = useState<Id<'finance_categories'> | null>(null);
  const [editingCategoryOwnerId, setEditingCategoryOwnerId] = useState<Id<'users'> | null>(null);

  const resetForm = useCallback(() => {
    setName(INITIAL_STATE.name);
    setParentIds(INITIAL_STATE.parentIds);
    setMonthlyBudget(INITIAL_STATE.monthlyBudget);
    setColor(INITIAL_STATE.color);
    setEditingCategoryId(null);
    setEditingCategoryOwnerId(null);
    setError(null);
  }, []);

  const loadForEditing = useCallback((category: CategoryFormData) => {
    setName(category.name);
    setParentIds(category.parentIds ?? []);
    setMonthlyBudget(category.monthlyBudget?.toString() ?? '');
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
      const parsedBudget = monthlyBudget.trim() ? Number(monthlyBudget.trim()) : undefined;

      if (editingCategoryId) {
        await updateCategoryMutation({
          categoryId: editingCategoryId,
          name: name.trim(),
          parentIds: parentIds.length > 0 ? parentIds : null,
          monthlyBudget: parsedBudget !== undefined ? parsedBudget : null,
          color: color ?? null,
        });
        resetForm();
        return true;
      }

      await createCategoryMutation({
        name: name.trim(),
        ...(parentIds.length > 0 ? { parentIds } : {}),
        ...(parsedBudget !== undefined ? { monthlyBudget: parsedBudget } : {}),
        ...(color ? { color } : {}),
      });
      resetForm();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar la categoría');
      return false;
    } finally {
      setIsSubmitting(false);
    }
  }, [createCategoryMutation, editingCategoryId, monthlyBudget, name, parentIds, color, resetForm, updateCategoryMutation]);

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
    monthlyBudget,
    setMonthlyBudget,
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
