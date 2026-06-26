import { useCallback, useState } from 'react';

import { useViewer } from '@/shared/hooks/useViewer';
import { useConvexMutation } from '@/lib/convex/mutations';
import { api, type Id } from '@/lib/convex/queries';

type StoreFormData = {
  storeId: Id<'finance_stores'>;
  name: string;
  userId?: Id<'users'>;
};

export type UseStoreFormReturn = {
  name: string;
  setName: (value: string) => void;
  error: string | null;
  isSubmitting: boolean;
  isDeleting: boolean;
  isEditing: boolean;
  isOwned: boolean;
  editingStoreId: Id<'finance_stores'> | null;
  resetForm: () => void;
  loadForEditing: (store: StoreFormData) => void;
  handleSubmit: () => Promise<{ id: Id<'finance_stores'> } | false | null>;
  handleDelete: () => Promise<boolean>;
};

const INITIAL_STATE = {
  name: '',
};

export function useStoreForm(currentUserId?: Id<'users'> | null): UseStoreFormReturn {
  const createStoreMutation = useConvexMutation(api['finance/stores'].createStore);
  const updateStoreMutation = useConvexMutation(api['finance/stores'].updateStore);
  const deleteStoreMutation = useConvexMutation(api['finance/stores'].deleteStore);
  const [name, setName] = useState(INITIAL_STATE.name);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [editingStoreId, setEditingStoreId] = useState<Id<'finance_stores'> | null>(null);
  const [editingStoreOwnerId, setEditingStoreOwnerId] = useState<Id<'users'> | null>(null);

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
        await updateStoreMutation({
          storeId: editingStoreId,
          name: name.trim(),
        });
        resetForm();
        return { id: editingStoreId };
      }

      const result = await createStoreMutation({
        name: name.trim(),
      }) as { id: Id<'finance_stores'> };
      resetForm();
      return result;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar la tienda');
      return null;
    } finally {
      setIsSubmitting(false);
    }
  }, [createStoreMutation, editingStoreId, name, resetForm, updateStoreMutation]);

  const handleDelete = useCallback(async () => {
    if (!editingStoreId) return false;
    setIsDeleting(true);
    setError(null);
    try {
      await deleteStoreMutation({ storeId: editingStoreId });
      resetForm();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo eliminar la tienda');
      return false;
    } finally {
      setIsDeleting(false);
    }
  }, [deleteStoreMutation, editingStoreId, resetForm]);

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
