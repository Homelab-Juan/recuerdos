import { t } from '@/i18n';
import { Body, Button, Input, SharedEditorModal } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { useWindowDimensions, View } from 'react-native';

import type { UseAccountFormReturn } from '../../hooks/useAccountForm';
import { FinanceAmountField } from './FinanceAmountField';
import { FinanceScopeField } from './FinanceScopeField';
import { OptionChipGroup } from './OptionChipGroup';

type AccountFormModalProps = {
  visible: boolean;
  onClose: () => void;
  form: UseAccountFormReturn;
};

export function AccountFormModal({ visible, onClose, form }: AccountFormModalProps) {
  const { colors } = useTheme();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const horizontalPadding = Math.max(12, Math.min(24, Math.round(windowWidth * 0.05)));
  const verticalPadding = 12;
  const sheetWidth = Math.min(560, Math.max(320, windowWidth - horizontalPadding * 2));
  const sheetMaxHeight = Math.max(360, windowHeight - 24);

  return (
    <SharedEditorModal
      visible={visible}
      title={t('finance.add_account')}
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
          <View style={{ flex: 1 }}>
            <Button label={t('common.create')} variant="primary" onPress={() => void form.handleSubmit().then((ok) => ok && onClose())} disabled={form.isSubmitting} fullWidth />
          </View>
        </View>
      )}
    >
      <Input label={t('finance.account_name')} value={form.name} onChangeText={form.setName} placeholder="Banco principal" />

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

      {form.error ? <Body color="danger">{form.error}</Body> : null}
    </SharedEditorModal>
  );
}
