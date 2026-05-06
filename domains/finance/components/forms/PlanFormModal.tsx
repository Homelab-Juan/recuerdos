import { t } from '@/i18n';
import { Body, Button, Input, SharedEditorModal } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { useWindowDimensions, View } from 'react-native';

import type { Id } from '@/lib/convex/queries';

import type { UsePlanFormReturn } from '../../hooks/usePlanForm';
import { FinanceAmountField } from './FinanceAmountField';
import { FinanceScopeField } from './FinanceScopeField';
import { OptionChipGroup } from './OptionChipGroup';

type CategoryOption = {
  id: Id<'finance_categories'>;
  name: string;
};

type PlanFormModalProps = {
  visible: boolean;
  onClose: () => void;
  form: UsePlanFormReturn;
  categories: CategoryOption[];
};

export function PlanFormModal({ visible, onClose, form, categories }: PlanFormModalProps) {
  const { colors } = useTheme();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const horizontalPadding = Math.max(12, Math.min(24, Math.round(windowWidth * 0.05)));
  const verticalPadding = 12;
  const sheetWidth = Math.min(620, Math.max(340, windowWidth - horizontalPadding * 2));
  const sheetMaxHeight = Math.max(380, windowHeight - 24);

  return (
    <SharedEditorModal
      visible={visible}
      title={t('finance.add_plan')}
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
      <OptionChipGroup
        label={t('finance.plan_type')}
        value={form.type}
        onChange={(value) => form.setType(value as UsePlanFormReturn['type'])}
        options={[
          { value: 'expense', label: t('finance.kind_expense') },
          { value: 'income', label: t('finance.kind_income') },
          { value: 'saving', label: t('finance.kind_saving') },
          { value: 'loan_payment', label: t('finance.kind_loan_payment') },
        ]}
      />

      <OptionChipGroup
        label={t('finance.category')}
        value={form.categoryId}
        onChange={(value) => form.setCategoryId(value as Id<'finance_categories'>)}
        options={categories.map((category) => ({ value: category.id, label: category.name }))}
        emptyLabel={t('finance.no_categories')}
      />

      <FinanceAmountField value={form.amount} onChangeText={form.setAmount} />

      <OptionChipGroup
        label={t('finance.frequency')}
        value={form.frequency}
        onChange={(value) => form.setFrequency(value as UsePlanFormReturn['frequency'])}
        options={[
          { value: 'monthly', label: t('finance.monthly') },
          { value: 'yearly', label: t('finance.yearly') },
          { value: 'custom', label: t('finance.custom') },
        ]}
      />

      <OptionChipGroup
        label={t('finance.variability')}
        value={form.variability}
        onChange={(value) => form.setVariability(value as UsePlanFormReturn['variability'])}
        options={[
          { value: 'fixed', label: t('finance.fixed') },
          { value: 'variable', label: t('finance.variable') },
        ]}
      />

      <OptionChipGroup
        label={t('finance.proration')}
        value={form.proration}
        onChange={(value) => form.setProration(value as UsePlanFormReturn['proration'])}
        options={[
          { value: 'none', label: t('common.none') },
          { value: 'monthly', label: t('finance.monthly') },
        ]}
      />

      <Input label={t('finance.month')} value={form.month} onChangeText={form.setMonth} placeholder="1-12" keyboardType="number-pad" />
      <Input label={t('finance.start_date')} value={form.startDate} onChangeText={form.setStartDate} placeholder="YYYY-MM-DD" />
      <Input label={t('finance.end_date')} value={form.endDate} onChangeText={form.setEndDate} placeholder="YYYY-MM-DD" />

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
      <Body color="subtext" style={{ color: colors.subtext }}>{t('finance.planning_subtitle')}</Body>
    </SharedEditorModal>
  );
}
