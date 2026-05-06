import { t } from '@/i18n';
import { Body, Button, Input, SharedEditorModal } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { useWindowDimensions, View } from 'react-native';

import type { Id } from '@/lib/convex/queries';
import type { UseCategoryFormReturn } from '../../hooks/useCategoryForm';
import { FinanceScopeField } from './FinanceScopeField';
import { OptionChipGroup } from './OptionChipGroup';

type CategoryOption = {
  id: Id<'finance_categories'>;
  name: string;
};

type CategoryFormModalProps = {
  visible: boolean;
  onClose: () => void;
  form: UseCategoryFormReturn;
  parentOptions: CategoryOption[];
};

export function CategoryFormModal({ visible, onClose, form, parentOptions }: CategoryFormModalProps) {
  const { colors } = useTheme();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const horizontalPadding = Math.max(12, Math.min(24, Math.round(windowWidth * 0.05)));
  const verticalPadding = 12;
  const sheetWidth = Math.min(560, Math.max(320, windowWidth - horizontalPadding * 2));
  const sheetMaxHeight = Math.max(360, windowHeight - 24);

  return (
    <SharedEditorModal
      visible={visible}
      title={t('finance.add_category')}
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
      <Input label={t('finance.category_name')} value={form.name} onChangeText={form.setName} placeholder="Comida" />

      <OptionChipGroup
        label={t('finance.category_type')}
        value={form.type}
        onChange={(value) => form.setType(value as UseCategoryFormReturn['type'])}
        options={[
          { value: 'expense', label: t('finance.kind_expense') },
          { value: 'income', label: t('finance.kind_income') },
          { value: 'saving', label: t('finance.kind_saving') },
          { value: 'loan', label: t('finance.loan_singular') },
        ]}
      />

      <OptionChipGroup
        label={t('finance.parent_category')}
        value={form.parentId ?? 'none'}
        onChange={(value) => form.setParentId(value === 'none' ? undefined : (value as Id<'finance_categories'>))}
        options={[
          { value: 'none', label: t('common.none') },
          ...parentOptions.map((category) => ({ value: category.id, label: category.name })),
        ]}
      />

      <Input label={t('finance.color')} value={form.color} onChangeText={form.setColor} placeholder="#FFAA00" />
      <Input label={t('finance.icon')} value={form.icon} onChangeText={form.setIcon} placeholder="🍔" />

      <FinanceScopeField
        scope={form.scope}
        groupId={form.groupId as any}
        onScopeChange={(scope) => {
          form.setScope(scope);
          if (scope === 'personal') {
            form.setGroupId(undefined);
          }
        }}
        onGroupIdChange={(groupId) => form.setGroupId(groupId as any)}
      />

      {form.error ? <Body color="danger">{form.error}</Body> : null}
    </SharedEditorModal>
  );
}
