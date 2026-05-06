import { t } from '@/i18n';
import { Body, Button, Input, SharedEditorModal } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { useWindowDimensions, View } from 'react-native';

import type { UseLoanFormReturn } from '../../hooks/useLoanForm';
import { FinanceScopeField } from './FinanceScopeField';
import { OptionChipGroup } from './OptionChipGroup';

type LoanFormModalProps = {
  visible: boolean;
  onClose: () => void;
  form: UseLoanFormReturn;
};

export function LoanFormModal({ visible, onClose, form }: LoanFormModalProps) {
  const { colors } = useTheme();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const horizontalPadding = Math.max(12, Math.min(24, Math.round(windowWidth * 0.05)));
  const verticalPadding = 12;
  const sheetWidth = Math.min(600, Math.max(340, windowWidth - horizontalPadding * 2));
  const sheetMaxHeight = Math.max(380, windowHeight - 24);

  return (
    <SharedEditorModal
      visible={visible}
      title={t('finance.add_loan')}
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
      <Input label={t('finance.loan_name')} value={form.name} onChangeText={form.setName} placeholder="Préstamo coche" />
      <Input label={t('finance.principal')} value={form.principal} onChangeText={form.setPrincipal} placeholder="10000" keyboardType="decimal-pad" />
      <Input label={t('finance.interest_rate')} value={form.interestRate} onChangeText={form.setInterestRate} placeholder="5" keyboardType="decimal-pad" />
      <Input label={t('finance.term_months')} value={form.termMonths} onChangeText={form.setTermMonths} placeholder="60" keyboardType="number-pad" />
      <Input label={t('finance.start_date')} value={form.startDate} onChangeText={form.setStartDate} placeholder="YYYY-MM-DD" />

      <OptionChipGroup
        label={t('finance.loan_type')}
        value={form.type}
        onChange={(value) => form.setType(value as UseLoanFormReturn['type'])}
        options={[
          { value: 'external', label: t('finance.loan_type_external') },
          { value: 'internal', label: t('finance.loan_type_internal') },
        ]}
      />

      <FinanceScopeField
        scope={form.scope}
        groupId={form.groupId}
        onScopeChange={(scope) => {
          form.setScope(scope);
          if (scope === 'personal') {
            form.setGroupId(undefined);
          }
        }}
        onGroupIdChange={(groupId) => form.setGroupId(groupId as any)}
      />

      {form.error ? <Body color="danger">{form.error}</Body> : null}
      <Body color="subtext" style={{ color: colors.subtext }}>{t('finance.loan_singular')}</Body>
    </SharedEditorModal>
  );
}
