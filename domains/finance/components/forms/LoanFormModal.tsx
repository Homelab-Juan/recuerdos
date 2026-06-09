import { t } from '@/i18n';
import { Body, Button, Input, SharedEditorModal } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { Alert, useWindowDimensions, View } from 'react-native';

import type { UseLoanFormReturn } from '../../hooks/useLoanForm';
import { OptionChipGroup } from './OptionChipGroup';

type LoanFormModalProps = {
  visible: boolean;
  onClose: () => void;
  form: UseLoanFormReturn;
  accounts?: { id: string; name: string }[];
};

export function LoanFormModal({ visible, onClose, form, accounts }: LoanFormModalProps) {
  const { colors } = useTheme();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const horizontalPadding = Math.max(12, Math.min(24, Math.round(windowWidth * 0.05)));
  const verticalPadding = 12;
  const sheetWidth = Math.min(600, Math.max(340, windowWidth - horizontalPadding * 2));
  const sheetMaxHeight = Math.max(380, windowHeight - 24);

  const isReadOnly = form.isEditing && !form.isOwned;

  const handleDeletePress = () => {
    Alert.alert(
      t('finance.delete_loan_title'),
      t('finance.delete_loan_confirm'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('finance.delete_loan_action'),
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
    if (!form.isEditing) return t('finance.add_loan');
    if (isReadOnly) return t('finance.shared_loan');
    return t('finance.edit_loan');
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
      <Input label={t('finance.loan_name')} value={form.name} onChangeText={form.setName} placeholder="Préstamo coche" editable={!isReadOnly} />
      <Input label={t('finance.principal')} value={form.principal} onChangeText={form.setPrincipal} placeholder="10000" keyboardType="decimal-pad" editable={!isReadOnly} />
      <Input label={t('finance.loan_interest_rate')} value={form.interestRate} onChangeText={form.setInterestRate} placeholder="5" keyboardType="decimal-pad" editable={!isReadOnly} />
      <Input label={t('finance.term_months')} value={form.termMonths} onChangeText={form.setTermMonths} placeholder="60" keyboardType="number-pad" editable={!isReadOnly} />
      <Input label={t('finance.start_date')} value={form.startDate} onChangeText={form.setStartDate} placeholder="YYYY-MM-DD" editable={!isReadOnly} />

      {accounts && accounts.length > 0 && (
        <OptionChipGroup
          label={t('finance.account')}
          value={form.accountId ?? ''}
          onChange={(value) => form.setAccountId(value as any)}
          options={accounts.map((acc) => ({ value: acc.id, label: acc.name }))}
        />
      )}

      <OptionChipGroup
        label={t('finance.loan_type')}
        value={form.type}
        onChange={(value) => form.setType(value as UseLoanFormReturn['type'])}
        options={[
          { value: 'external', label: t('finance.loan_type_external') },
          { value: 'internal', label: t('finance.loan_type_internal') },
        ]}
      />

      {form.isEditing && form.isOwned && (
        <View style={{ marginTop: 8 }}>
          <Button
            label={form.isDeleting ? t('common.loading') : t('finance.delete_loan_action')}
            variant="danger"
            onPress={handleDeletePress}
            disabled={form.isDeleting}
            fullWidth
          />
        </View>
      )}

      {form.error ? <Body color="danger">{form.error}</Body> : null}
      <Body color="subtext" style={{ color: colors.subtext }}>{t('finance.loan_singular')}</Body>
    </SharedEditorModal>
  );
}
