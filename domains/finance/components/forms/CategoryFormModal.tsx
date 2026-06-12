import { t } from '@/i18n';
import { Body, Button, Caption, Input, Micro, SharedEditorModal, ThemedCard } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { Alert, Pressable, TextInput, useWindowDimensions, View } from 'react-native';

import type { Id } from '@/lib/convex/queries';
import type { UseCategoryFormReturn } from '../../hooks/useCategoryForm';
import { getFinanceCategoryTypeLabel } from '../../utils/categoryTypes';
import { OptionChipGroup } from './OptionChipGroup';

type CategoryOption = {
  id: Id<'finance_categories'>;
  name: string;
  type: 'income' | 'expense' | 'saving' | 'loan' | 'investment';
  parentId?: Id<'finance_categories'>;
};

type CategoryFormModalProps = {
  visible: boolean;
  onClose: () => void;
  form: UseCategoryFormReturn;
  parentOptions: CategoryOption[];
  onEditSubcategory?: (categoryId: Id<'finance_categories'>) => void;
  onAddSubcategory?: () => void;
};

export function CategoryFormModal({ visible, onClose, form, parentOptions, onEditSubcategory, onAddSubcategory }: CategoryFormModalProps) {
  const { colors } = useTheme();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const horizontalPadding = Math.max(12, Math.min(24, Math.round(windowWidth * 0.05)));
  const verticalPadding = 12;
  const sheetWidth = Math.min(560, Math.max(320, windowWidth - horizontalPadding * 2));
  const sheetMaxHeight = Math.max(360, windowHeight - 24);

  const isReadOnly = form.isEditing && !form.isOwned;

  const filteredParentOptions = parentOptions.filter(
    (opt) => opt.type === form.type && opt.id !== (form as any).editingCategoryId,
  );

  const subcategories = form.isEditing
    ? parentOptions.filter((opt) => opt.parentId === (form as any).editingCategoryId)
    : [];

  const handleDeletePress = () => {
    Alert.alert(
      t('finance.delete_category_title'),
      t('finance.delete_category_confirm'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('finance.delete_category_action'),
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
    if (!form.isEditing) return t('finance.add_category');
    if (isReadOnly) return t('finance.shared_category');
    return t('finance.edit_category');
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
      <Input
        label={t('finance.category_name')}
        value={form.name}
        onChangeText={form.setName}
        placeholder="Comida"
        editable={!isReadOnly}
      />

      <OptionChipGroup
        label={t('finance.category_type')}
        value={form.type}
        onChange={(value) => form.setType(value as UseCategoryFormReturn['type'])}
        options={[
          { value: 'expense', label: getFinanceCategoryTypeLabel('expense') },
          { value: 'income', label: getFinanceCategoryTypeLabel('income') },
          { value: 'saving', label: getFinanceCategoryTypeLabel('saving') },
          { value: 'loan', label: getFinanceCategoryTypeLabel('loan') },
          { value: 'investment', label: getFinanceCategoryTypeLabel('investment') },
        ]}
      />

      <View style={{ gap: 4 }}>
        <Body color="subtext">{t('finance.monthly_budget')}</Body>
        <View style={{ flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: colors.border, borderRadius: 14, backgroundColor: colors.card }}>
          <TextInput
            value={form.monthlyBudget}
            onChangeText={form.setMonthlyBudget}
            placeholder={t('finance.budget_placeholder')}
            keyboardType="numeric"
            editable={!isReadOnly}
            style={{ flex: 1, minHeight: 44, paddingHorizontal: 12, color: colors.text, fontWeight: '500' }}
            placeholderTextColor={colors.subtext}
          />
          <Caption color="subtext" style={{ paddingRight: 12, fontWeight: '600' }}>€</Caption>
        </View>
      </View>

      {filteredParentOptions.length > 0 && (
        <OptionChipGroup
          label={t('finance.parent_category')}
          value={form.parentId ?? 'none'}
          onChange={(value) => form.setParentId(value === 'none' ? undefined : (value as Id<'finance_categories'>))}
          options={[
            { value: 'none', label: t('common.none') },
            ...filteredParentOptions.map((category) => ({ value: category.id, label: category.name })),
          ]}
        />
      )}

      <Input
        label={t('finance.color')}
        value={form.color}
        onChangeText={form.setColor}
        placeholder="#FFAA00"
        editable={!isReadOnly}
      />
      <Input
        label={t('finance.icon')}
        value={form.icon}
        onChangeText={form.setIcon}
        placeholder="🍔"
        editable={!isReadOnly}
      />

      {form.isEditing && subcategories.length > 0 && (
        <View style={{ marginTop: 4 }}>
          <Micro color="subtext" style={{ letterSpacing: 1, marginBottom: 8 }}>
            {t('finance.subcategories').toUpperCase()}
          </Micro>
          <View style={{ gap: 8 }}>
            {subcategories.map((sub) => (
              <Pressable
                key={sub.id}
                onPress={() => onEditSubcategory?.(sub.id)}
                style={({ pressed }) => ({
                  opacity: pressed ? 0.7 : 1,
                })}
              >
                <ThemedCard style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 10 }}>
                  <Caption>{sub.name}</Caption>
                  <Caption color="subtext">›</Caption>
                </ThemedCard>
              </Pressable>
            ))}
          </View>
        </View>
      )}

      {form.isEditing && form.isOwned && onAddSubcategory && (
        <View style={{ marginTop: 4 }}>
          <Button
            label={`+ ${t('finance.add_subcategory')}`}
            variant="secondary"
            onPress={onAddSubcategory}
            fullWidth
          />
        </View>
      )}

      {form.isEditing && form.isOwned && (
        <View style={{ marginTop: 8 }}>
          <Button
            label={form.isDeleting ? t('common.loading') : t('finance.delete_category_action')}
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
