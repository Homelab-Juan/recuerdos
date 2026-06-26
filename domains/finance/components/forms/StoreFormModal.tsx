import { t } from '@/i18n';
import { Body, Button, Input, SharedEditorModal } from '@/shared/ui/components';
import { Alert, useWindowDimensions, View } from 'react-native';

import type { Id } from '@/lib/convex/queries';
import type { UseStoreFormReturn } from '../../hooks/useStoreForm';

type StoreFormModalProps = {
  visible: boolean;
  onClose: () => void;
  form: UseStoreFormReturn;
  onSaved?: (store: { id: Id<'finance_stores'>; name: string }) => void;
};

export function StoreFormModal({ visible, onClose, form, onSaved }: StoreFormModalProps) {
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const horizontalPadding = Math.max(12, Math.min(24, Math.round(windowWidth * 0.05)));
  const verticalPadding = 12;
  const sheetWidth = Math.min(560, Math.max(320, windowWidth - horizontalPadding * 2));
  const sheetMaxHeight = Math.max(360, windowHeight - 24);

  const isReadOnly = form.isEditing && !form.isOwned;

  const handleDeletePress = () => {
    Alert.alert(
      t('finance.delete_store_title'),
      t('finance.delete_store_confirm'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('finance.delete_store_action'),
          style: 'destructive',
          onPress: async () => {
            const ok = await form.handleDelete();
            if (ok) onClose();
          },
        },
      ],
    );
  };

  const getTitle = () => {
    if (!form.isEditing) return t('finance.add_store');
    if (isReadOnly) return t('finance.shared_store');
    return t('finance.edit_store');
  };

  return (
    <SharedEditorModal
      visible={visible}
      title={getTitle()}
      onClose={() => {
        form.resetForm();
        onClose();
      }}
      width={sheetWidth}
      maxHeight={sheetMaxHeight}
      horizontalPadding={horizontalPadding}
      verticalPadding={verticalPadding}
      bodyContentContainerStyle={{ gap: 14 }}
      footer={(
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <Button label={t('common.cancel')} variant="secondary" onPress={onClose} fullWidth />
          </View>
          {!isReadOnly && (
            <View style={{ flex: 1 }}>
              <Button
                label={form.isEditing ? t('common.save') : t('common.create')}
                variant="primary"
                onPress={() => void form.handleSubmit().then((result) => {
                  if (result) {
                    onSaved?.({ id: result.id, name: form.name });
                    onClose();
                  }
                })}
                disabled={form.isSubmitting}
                fullWidth
              />
            </View>
          )}
        </View>
      )}
    >
      <Input
        label={t('finance.store_name')}
        value={form.name}
        onChangeText={form.setName}
        placeholder="Mercadona"
        editable={!isReadOnly}
      />

      {form.isEditing && form.isOwned && (
        <View style={{ marginTop: 8 }}>
          <Button
            label={form.isDeleting ? t('common.loading') : t('finance.delete_store_action')}
            variant="danger"
            onPress={handleDeletePress}
            disabled={form.isDeleting}
            fullWidth
          />
        </View>
      )}

      {form.error ? <Body color="danger">{form.error}</Body> : null}
    </SharedEditorModal>
  );
}
