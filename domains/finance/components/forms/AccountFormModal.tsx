import { t } from '@/i18n';
import { Body, Button, Input, SharedEditorModal } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { Alert, useWindowDimensions, View } from 'react-native';

import type { UseAccountFormReturn } from '../../hooks/useAccountForm';
import { FinanceAmountField } from './FinanceAmountField';
import { FinanceScopeField } from './FinanceScopeField';
import { OptionChipGroup } from './OptionChipGroup';

type AccountFormModalProps = {
  visible: boolean;
  onClose: () => void;
  form: UseAccountFormReturn;
  incomeCategories?: { id: string; name: string }[];
};

export function AccountFormModal({ visible, onClose, form, incomeCategories }: AccountFormModalProps) {
  const { colors } = useTheme();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const horizontalPadding = Math.max(12, Math.min(24, Math.round(windowWidth * 0.05)));
  const verticalPadding = 12;
  const sheetWidth = Math.min(560, Math.max(320, windowWidth - horizontalPadding * 2));
  const sheetMaxHeight = Math.max(420, windowHeight - 24);

  const parsedBalance = Number.parseFloat(form.initialBalance.replace(',', '.')) || 0;
  const showCategoryPicker = !form.isEditing && parsedBalance > 0 && (incomeCategories?.length ?? 0) > 0;
  const isReadOnly = form.isEditing && !form.isOwned;

  const handleCategorySelect = (categoryId: string) => {
    form.setInitialBalanceCategoryId(categoryId as any);
  };

  const handleDeletePress = () => {
    Alert.alert(
      t('finance.delete_account_title'),
      t('finance.delete_account_confirm'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('finance.delete_account_action'),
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
    if (!form.isEditing) return t('finance.add_account');
    if (isReadOnly) return t('finance.shared_account');
    return t('finance.edit_account');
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
                onPress={() => void form.handleSubmit().then((ok) => ok && onClose())}
                disabled={form.isSubmitting}
                fullWidth
              />
            </View>
          )}
        </View>
      )}
    >
      <Input label={t('finance.account_name')} value={form.name} onChangeText={form.setName} placeholder="Banco principal" editable={!isReadOnly} />

      <OptionChipGroup
        label={t('finance.account_type')}
        value={form.type}
        onChange={(value) => form.setType(value as UseAccountFormReturn['type'])}
        options={[
          { value: 'bank', label: t('finance.account_type_bank') },
          { value: 'cash', label: t('finance.account_type_cash') },
          { value: 'virtual', label: t('finance.account_type_virtual') },
          { value: 'saving', label: t('finance.account_type_saving') },
        ]}
      />

      <FinanceAmountField value={form.initialBalance} onChangeText={form.setInitialBalance} />

      {showCategoryPicker && (
        <View style={{ gap: 6 }}>
          <Body color="subtext" style={{ letterSpacing: 1, fontSize: 12 }}>{t('finance.initial_balance_category').toUpperCase()}</Body>
          <OptionChipGroup
            label=""
            value={form.initialBalanceCategoryId ?? ''}
            onChange={(value) => handleCategorySelect(value as string)}
            options={(incomeCategories ?? []).map((cat) => ({ value: cat.id, label: cat.name }))}
          />
        </View>
      )}

      <Input label={t('finance.currency')} value={form.currency} editable={false} style={{ color: colors.subtext }} />

      <FinanceScopeField
        scope={form.scope}
        groupId={form.groupId}
        onScopeChange={(scope) => {
          form.setScope(scope);
          if (scope === 'personal') {
            form.setGroupId(undefined);
          } else if (!form.groupId) {
            form.setGroupId(undefined);
          }
        }}
        onGroupIdChange={(groupId) => form.setGroupId(groupId as any)}
      />

      {form.isEditing && form.isOwned && (
        <View style={{ marginTop: 8 }}>
          <Button
            label={form.isDeleting ? t('common.loading') : t('finance.delete_account_action')}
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
