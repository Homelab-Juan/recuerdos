import { useCallback, useState } from 'react';

import { useCurrentUserId } from '@/lib/auth';
import { storeRepository } from '@/lib/repositories/finance/storeRepository';
import { resolveErrorMessage } from '@/shared/utils/resolveErrorMessage';
import type { StoreId, UserId } from '@/lib/types/branded';

type StoreFormData = {
  storeId: StoreId;
  name: string;
  userId?: UserId;
};

export type UseStoreFormReturn = {
  name: string;
  setName: (value: string) => void;
  error: string | null;
  isSubmitting: boolean;
  isDeleting: boolean;
  isEditing: boolean;
  isOwned: boolean;
  editingStoreId: StoreId | null;
  resetForm: () => void;
  loadForEditing: (store: StoreFormData) => void;
  handleSubmit: () => Promise<{ id: StoreId } | false | null>;
  handleDelete: () => Promise<boolean>;
};

const INITIAL_STATE = {
  name: '',
};

export function useStoreForm(): UseStoreFormReturn {
  const currentUserId = useCurrentUserId();
  const [name, setName] = useState(INITIAL_STATE.name);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [editingStoreId, setEditingStoreId] = useState<StoreId | null>(null);
  const [editingStoreOwnerId, setEditingStoreOwnerId] = useState<UserId | null>(null);

  const resetForm = useCallback(() => {
    setName(INITIAL_STATE.name);
    setEditingStoreId(null);
    setEditingStoreOwnerId(null);
    setError(null);
  }, []);

  const loadForEditing = useCallback((store: StoreFormData) => {
    setName(store.name);
    setEditingStoreId(store.storeId);
    setEditingStoreOwnerId(store.userId ?? null);
    setError(null);
  }, []);

  const isEditing = editingStoreId !== null;
  const isOwned = !editingStoreOwnerId || editingStoreOwnerId === currentUserId;

  const handleSubmit = useCallback(async () => {
    if (!name.trim()) {
      setError('El nombre es obligatorio');
      return false;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      if (editingStoreId) {
        await storeRepository.update(editingStoreId, {
          name: name.trim(),
        });
        resetForm();
        return { id: editingStoreId };
      }

      const result = await storeRepository.create({
        userId: currentUserId!,
        name: name.trim(),
        isDeleted: false,
      });
      resetForm();
      return { id: result.recordId as StoreId };
    } catch (err) {
      setError(resolveErrorMessage(err));
      return null;
    } finally {
      setIsSubmitting(false);
    }
  }, [currentUserId, editingStoreId, name, resetForm]);

  const handleDelete = useCallback(async () => {
    if (!editingStoreId) return false;
    setIsDeleting(true);
    setError(null);
    try {
      await storeRepository.softDelete(editingStoreId);
      resetForm();
      return true;
    } catch (err) {
      setError(resolveErrorMessage(err));
      return false;
    } finally {
      setIsDeleting(false);
    }
  }, [editingStoreId, resetForm]);

  return {
    name,
    setName,
    error,
    isSubmitting,
    isDeleting,
    isEditing,
    isOwned,
    editingStoreId,
    resetForm,
    loadForEditing,
    handleSubmit,
    handleDelete,
  };
}
