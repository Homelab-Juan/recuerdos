import { t } from '@/i18n';
import { Body, Button, Input, SharedEditorModal } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { Alert, useWindowDimensions, View } from 'react-native';

import type { UseAccountFormReturn } from '../../hooks/useAccountForm';
import { FinanceAmountField } from './FinanceAmountField';
import { OptionChipGroup } from './OptionChipGroup';

type AccountOption = { id: string; name: string; type: string };

type AccountFormModalProps = {
  visible: boolean;
  onClose: () => void;
  form: UseAccountFormReturn;
  availableAccounts?: AccountOption[];
};

export function AccountFormModal({ visible, onClose, form, availableAccounts = [] }: AccountFormModalProps) {
  const { colors } = useTheme();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const horizontalPadding = Math.max(12, Math.min(24, Math.round(windowWidth * 0.05)));
  const verticalPadding = 12;
  const sheetWidth = Math.min(560, Math.max(320, windowWidth - horizontalPadding * 2));
  const sheetMaxHeight = Math.max(420, windowHeight - 24);

  const isReadOnly = form.isEditing && !form.isOwned;
  const isCredit = form.type === 'credit';
  const showInitialBalance = !form.isEditing && !isCredit;

  const nonCreditAccounts = availableAccounts.filter((a) => a.type !== 'credit');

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
          { value: 'checking', label: t('finance.account_type_checking') },
          { value: 'savings', label: t('finance.account_type_savings') },
          { value: 'investment', label: t('finance.account_type_investment') },
          { value: 'credit', label: t('finance.account_type_credit') },
        ]}
      />

      {isCredit && (
        <>
          <OptionChipGroup
            label={t('finance.credit_parent_account')}
            value={form.parentAccountId ?? ''}
            onChange={(value) => form.setParentAccountId(value as any)}
            options={nonCreditAccounts.map((a) => ({ value: a.id, label: a.name }))}
          />

          <View style={{ gap: 6 }}>
            <Body color="subtext" style={{ letterSpacing: 1, fontSize: 12 }}>{t('finance.credit_limit').toUpperCase()}</Body>
            <FinanceAmountField
              value={form.creditLimit}
              onChangeText={form.setCreditLimit}
            />
          </View>

          <View style={{ gap: 6 }}>
            <Body color="subtext" style={{ letterSpacing: 1, fontSize: 12 }}>{t('finance.payment_day').toUpperCase()}</Body>
            <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
              <View style={{ flex: 1 }}>
                <Input
                  value={form.paymentDay}
                  onChangeText={form.setPaymentDay}
                  placeholder="1-31"
                  keyboardType="number-pad"
                  editable={!isReadOnly}
                />
              </View>
              <Button
                label={t('finance.payment_day_last')}
                variant={form.paymentDay === '0' ? 'primary' : 'secondary'}
                onPress={() => form.setPaymentDay(form.paymentDay === '0' ? '' : '0')}
                fullWidth={false}
              />
            </View>
          </View>

          <View style={{ gap: 6 }}>
            <Body color="subtext" style={{ letterSpacing: 1, fontSize: 12 }}>{t('finance.reset_day').toUpperCase()}</Body>
            <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
              <View style={{ flex: 1 }}>
                <Input
                  value={form.resetDay}
                  onChangeText={form.setResetDay}
                  placeholder="1-31"
                  keyboardType="number-pad"
                  editable={!isReadOnly}
                />
              </View>
              <Button
                label={t('finance.reset_day_last')}
                variant={form.resetDay === '0' ? 'primary' : 'secondary'}
                onPress={() => form.setResetDay(form.resetDay === '0' ? '' : '0')}
                fullWidth={false}
              />
            </View>
          </View>

          <Input
            label={t('finance.installment_months')}
            value={form.installmentMonths}
            onChangeText={form.setInstallmentMonths}
            placeholder="1"
            keyboardType="number-pad"
            editable={!isReadOnly}
          />

          <Input
            label={t('finance.interest_rate')}
            value={form.interestRate}
            onChangeText={form.setInterestRate}
            placeholder="0"
            keyboardType="decimal-pad"
            editable={!isReadOnly}
          />
        </>
      )}

      {showInitialBalance && <FinanceAmountField value={form.initialBalance} onChangeText={form.setInitialBalance} />}

      <Input label={t('finance.currency')} value={form.currency} editable={false} style={{ color: colors.subtext }} />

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
