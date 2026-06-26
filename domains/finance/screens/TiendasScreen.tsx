import { useViewer } from '@/shared/hooks/useViewer';
import { t } from '@/i18n';
import { Body } from '@/shared/ui/components';
import { Screen } from '@/shared/ui/layout';
import { useCallback, useState } from 'react';
import { View } from 'react-native';

import type { Id } from '@/lib/convex/queries';
import { StoreList, type StoreListRow } from '../components';
import { ShareEntitySheet, StoreFormModal } from '../components/forms';
import { useStoreForm, useStores } from '../hooks';

export function TiendasScreen() {
  const { stores, isLoading } = useStores();
  const viewer = useViewer();
  const currentUserId = viewer?._id ?? null;
  const [showStoreModal, setShowStoreModal] = useState(false);
  const [shareTarget, setShareTarget] = useState<StoreListRow | null>(null);
  const storeForm = useStoreForm(currentUserId);

  const storeRows: StoreListRow[] = stores.map((store: any) => ({
    id: store.id,
    name: store.name,
    userId: store.userId,
  }));

  const openStoreModal = () => {
    storeForm.resetForm();
    setShowStoreModal(true);
  };

  const openEditStoreModal = (store: StoreListRow) => {
    storeForm.loadForEditing({
      storeId: store.id as Id<'finance_stores'>,
      name: store.name,
      userId: store.userId as Id<'users'> | undefined,
    });
    setShowStoreModal(true);
  };

  const openShareStoreModal = useCallback((store: StoreListRow) => {
    setShareTarget(store);
  }, []);

  const closeShareStoreModal = useCallback(() => {
    setShareTarget(null);
  }, []);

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
        <StoreList
          stores={storeRows}
          currentUserId={currentUserId}
          onEdit={openEditStoreModal}
          onShare={openShareStoreModal}
          onAddStore={openStoreModal}
        />

        <View style={{ height: 24 }} />
      </Screen>

      <StoreFormModal
        visible={showStoreModal}
        onClose={() => setShowStoreModal(false)}
        form={storeForm}
      />
      <ShareEntitySheet
        visible={shareTarget !== null}
        onClose={closeShareStoreModal}
        entity={shareTarget}
        entityType="store"
      />
    </>
  );
}
