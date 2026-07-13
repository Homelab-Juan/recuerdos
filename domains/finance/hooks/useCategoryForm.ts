import { useCallback, useState } from 'react';

import { useCurrentUserId } from '@/lib/auth';
import { categoryRepository } from '@/lib/repositories/finance/categoryRepository';
import { resolveErrorMessage } from '@/shared/utils/resolveErrorMessage';
import type { CategoryId, UserId } from '@/lib/types/branded';

type CategoryFormData = {
  categoryId: CategoryId;
  name: string;
  parentIds?: CategoryId[];
  color?: string;
  userId?: UserId;
};

export type UseCategoryFormReturn = {
  name: string;
  setName: (value: string) => void;
  parentIds: CategoryId[];
  setParentIds: (value: CategoryId[]) => void;
  color: string | undefined;
  setColor: (value: string | undefined) => void;
  error: string | null;
  isSubmitting: boolean;
  isDeleting: boolean;
  isEditing: boolean;
  isOwned: boolean;
  editingCategoryId: CategoryId | null;
  resetForm: () => void;
  loadForEditing: (category: CategoryFormData) => void;
  handleSubmit: () => Promise<{ id: CategoryId } | false | null>;
  handleDelete: () => Promise<boolean>;
};

const INITIAL_STATE = {
  name: '',
  parentIds: [] as CategoryId[],
  color: undefined as string | undefined,
};

export function useCategoryForm(): UseCategoryFormReturn {
  const currentUserId = useCurrentUserId();
  const [name, setName] = useState(INITIAL_STATE.name);
  const [parentIds, setParentIds] = useState<CategoryId[]>(INITIAL_STATE.parentIds);
  const [color, setColor] = useState<string | undefined>(INITIAL_STATE.color);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [editingCategoryId, setEditingCategoryId] = useState<CategoryId | null>(null);
  const [editingCategoryOwnerId, setEditingCategoryOwnerId] = useState<UserId | null>(null);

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
        await categoryRepository.update(editingCategoryId, {
          name: name.trim(),
          parentIds: parentIds.length > 0 ? parentIds : undefined,
          color: color ?? undefined,
        });
        resetForm();
        return { id: editingCategoryId };
      }

      const result = await categoryRepository.create({
        userId: currentUserId!,
        name: name.trim(),
        parentIds: parentIds.length > 0 ? parentIds : undefined,
        color: color ?? undefined,
        isDeleted: false,
      });
      resetForm();
      return { id: result.recordId as CategoryId };
    } catch (err) {
      setError(resolveErrorMessage(err));
      return null;
    } finally {
      setIsSubmitting(false);
    }
  }, [currentUserId, editingCategoryId, name, parentIds, color, resetForm]);

  const handleDelete = useCallback(async () => {
    if (!editingCategoryId) return false;
    setIsDeleting(true);
    setError(null);
    try {
      await categoryRepository.softDelete(editingCategoryId);
      resetForm();
      return true;
    } catch (err) {
      setError(resolveErrorMessage(err));
      return false;
    } finally {
      setIsDeleting(false);
    }
  }, [editingCategoryId, resetForm]);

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
