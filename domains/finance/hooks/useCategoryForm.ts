import { useCallback, useState } from 'react';

import { useConvexMutation } from '@/lib/convex/mutations';
import { api, type Id } from '@/lib/convex/queries';

type CategoryFormData = {
  categoryId: Id<'finance_categories'>;
  name: string;
  type: 'income' | 'expense' | 'saving' | 'loan' | 'investment';
  parentId?: Id<'finance_categories'>;
  color?: string;
  icon?: string;
  monthlyBudget?: number;
  userId?: Id<'users'>;
};

export type UseCategoryFormReturn = {
  name: string;
  setName: (value: string) => void;
  type: 'income' | 'expense' | 'saving' | 'loan' | 'investment';
  setType: (value: 'income' | 'expense' | 'saving' | 'loan' | 'investment') => void;
  parentId: Id<'finance_categories'> | undefined;
  setParentId: (value: Id<'finance_categories'> | undefined) => void;
  color: string;
  setColor: (value: string) => void;
  icon: string;
  setIcon: (value: string) => void;
  monthlyBudget: string;
  setMonthlyBudget: (value: string) => void;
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
  type: 'expense' as const,
  parentId: undefined as Id<'finance_categories'> | undefined,
  color: '',
  icon: '',
  monthlyBudget: '',
};

export function useCategoryForm(): UseCategoryFormReturn {
  const createCategoryMutation = useConvexMutation(api['finance/categories'].createCategory);
  const updateCategoryMutation = useConvexMutation(api['finance/categories'].updateCategory);
  const deleteCategoryMutation = useConvexMutation(api['finance/categories'].deleteCategory);
  const [name, setName] = useState(INITIAL_STATE.name);
  const [type, setType] = useState<UseCategoryFormReturn['type']>(INITIAL_STATE.type);
  const [parentId, setParentId] = useState<Id<'finance_categories'> | undefined>(INITIAL_STATE.parentId);
  const [color, setColor] = useState(INITIAL_STATE.color);
  const [icon, setIcon] = useState(INITIAL_STATE.icon);
  const [monthlyBudget, setMonthlyBudget] = useState(INITIAL_STATE.monthlyBudget);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [editingCategoryId, setEditingCategoryId] = useState<Id<'finance_categories'> | null>(null);
  const [editingCategoryOwnerId, setEditingCategoryOwnerId] = useState<Id<'users'> | null>(null);

  const resetForm = useCallback(() => {
    setName(INITIAL_STATE.name);
    setType(INITIAL_STATE.type);
    setParentId(INITIAL_STATE.parentId);
    setColor(INITIAL_STATE.color);
    setIcon(INITIAL_STATE.icon);
    setMonthlyBudget(INITIAL_STATE.monthlyBudget);
    setEditingCategoryId(null);
    setEditingCategoryOwnerId(null);
    setError(null);
  }, []);

  const loadForEditing = useCallback((category: CategoryFormData) => {
    setName(category.name);
    setType(category.type);
    setParentId(category.parentId);
    setColor(category.color ?? '');
    setIcon(category.icon ?? '');
    setMonthlyBudget(category.monthlyBudget?.toString() ?? '');
    setEditingCategoryId(category.categoryId);
    setEditingCategoryOwnerId(category.userId ?? null);
    setError(null);
  }, []);

  const isEditing = editingCategoryId !== null;
  const currentUserId = undefined as Id<'users'> | undefined;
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
          type,
          ...(parentId !== undefined ? { parentId } : {}),
          ...(color.trim() ? { color: color.trim() } : { color: null }),
          ...(icon.trim() ? { icon: icon.trim() } : { icon: null }),
          monthlyBudget: parsedBudget !== undefined ? parsedBudget : null,
        });
        resetForm();
        return true;
      }

      await createCategoryMutation({
        name: name.trim(),
        type,
        ...(parentId ? { parentId } : {}),
        ...(color.trim() ? { color: color.trim() } : {}),
        ...(icon.trim() ? { icon: icon.trim() } : {}),
        ...(parsedBudget !== undefined ? { monthlyBudget: parsedBudget } : {}),
      });
      resetForm();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar la categoría');
      return false;
    } finally {
      setIsSubmitting(false);
    }
  }, [color, createCategoryMutation, editingCategoryId, icon, monthlyBudget, name, parentId, resetForm, type, updateCategoryMutation]);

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
    type,
    setType,
    parentId,
    setParentId,
    color,
    setColor,
    icon,
    setIcon,
    monthlyBudget,
    setMonthlyBudget,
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
