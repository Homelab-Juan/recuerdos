import { useViewer } from '@/lib/auth';
import { t } from '@/i18n';
import { Body } from '@/shared/ui/components';
import { Screen } from '@/shared/ui/layout';
import { useCallback, useState } from 'react';
import { View } from 'react-native';

import type { StoreId, UserId } from '@/lib/types/branded';
import { StoreDetailSection } from '../components/StoreDetailSection';
import { StoreList, type StoreListRow } from '../components';
import { ShareEntitySheet, StoreFormModal } from '../components/forms';
import { useStoreForm, useStoresView } from '../hooks';

export function StoresScreen() {
  const view = useStoresView();
  const viewer = useViewer();
  const currentUserId = viewer?._id ?? null;
  const [showStoreModal, setShowStoreModal] = useState(false);
  const [shareTarget, setShareTarget] = useState<StoreListRow | null>(null);
  const [selectedStoreId, setSelectedStoreId] = useState<string | null>(null);
  const storeForm = useStoreForm();

  const storeRows: StoreListRow[] = view.stores.map((store) => ({
    id: store.id,
    name: store.name,
    userId: store.userId,
    spend: view.spendByStore.get(store.id)?.amount,
  }));

  const selectedStore = selectedStoreId
    ? storeRows.find((store) => store.id === selectedStoreId) ?? null
    : null;
  const selectedDetail = selectedStore ? view.storeDetail(selectedStore.id) : null;

  const openStoreModal = () => {
    storeForm.resetForm();
    setShowStoreModal(true);
  };

  const openEditStoreModal = (store: StoreListRow) => {
    storeForm.loadForEditing({
      storeId: store.id as StoreId,
      name: store.name,
      userId: store.userId as UserId | undefined,
    });
    setShowStoreModal(true);
  };

  const selectStore = useCallback((store: StoreListRow) => {
    setSelectedStoreId(store.id);
  }, []);

  const openShareStoreModal = useCallback((store: StoreListRow) => {
    setShareTarget(store);
  }, []);

  const closeShareStoreModal = useCallback(() => {
    setShareTarget(null);
  }, []);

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
        <StoreList
          stores={storeRows}
          currentUserId={currentUserId}
          onSelect={selectStore}
          onEdit={openEditStoreModal}
          onShare={openShareStoreModal}
          onAddStore={openStoreModal}
        />

        {selectedStore && selectedDetail ? (
          <StoreDetailSection
            storeName={selectedStore.name}
            amount={selectedDetail.amount}
            hours={selectedDetail.hours}
            onClose={() => setSelectedStoreId(null)}
          />
        ) : null}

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
