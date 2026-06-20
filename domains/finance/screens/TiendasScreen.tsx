import { useViewer } from '@/hooks/useViewer';
import { t } from '@/i18n';
import { Body } from '@/ui/components';
import { Screen } from '@/ui/layout';
import { useState } from 'react';
import { View } from 'react-native';

import type { Id } from '@/lib/convex/queries';
import { StoreList, StoreFormModal, type StoreListRow } from '../components';
import { useStoreForm, useStores } from '../hooks';

export function TiendasScreen() {
  const { stores, isLoading } = useStores();
  const viewer = useViewer();
  const currentUserId = viewer?._id ?? null;
  const [showStoreModal, setShowStoreModal] = useState(false);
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
          onAddStore={openStoreModal}
        />

        <View style={{ height: 24 }} />
      </Screen>

      <StoreFormModal
        visible={showStoreModal}
        onClose={() => setShowStoreModal(false)}
        form={storeForm}
      />
    </>
  );
}
