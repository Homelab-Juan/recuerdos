import { t } from '@/i18n';
import { Body, Button, Input, Micro, ThemedCard } from '@/shared/ui/components';
import { useTheme } from '@/shared/ui/theme';
import { ChevronRight } from 'lucide-react-native';
import React from 'react';
import { Pressable, View } from 'react-native';

import type { Id } from '@/lib/convex/queries';
import type { UseCategoryFormReturn } from '../../hooks/useCategoryForm';
import { ChipGroup } from '@/shared/ui/components/sheets/ChipGroup';
import { ColorPickerField } from '@/shared/ui/components/sheets/ColorPickerField';
import { Sheet } from '@/shared/ui/components/sheets/Sheet';
import { SheetSection } from '@/shared/ui/components/sheets/SheetSection';

type CategoryOption = {
  id: Id<'finance_categories'>;
  name: string;
  parentIds?: Id<'finance_categories'>[];
};

type CategoryFormModalProps = {
  visible: boolean;
  onClose: () => void;
  form: UseCategoryFormReturn;
  parentOptions: CategoryOption[];
  onEditSubcategory?: (categoryId: Id<'finance_categories'>) => void;
  onAddSubcategory?: () => void;
  onSaved?: (category: { id: Id<'finance_categories'>; name: string }) => void;
};

export function CategoryFormModal({ visible, onClose, form, parentOptions, onEditSubcategory, onAddSubcategory, onSaved }: CategoryFormModalProps) {
  const { colors } = useTheme();
  const isReadOnly = form.isEditing && !form.isOwned;
  const showDelete = form.isEditing && form.isOwned;

  const filteredParentOptions = parentOptions.filter(
    (opt) => opt.id !== (form as any).editingCategoryId,
  );

  const subcategories = form.isEditing
    ? parentOptions.filter((opt) => opt.parentIds && opt.parentIds.includes((form as any).editingCategoryId))
    : [];

  const getTitle = () => {
    if (!form.isEditing) return t('finance.add_category');
    if (isReadOnly) return t('finance.shared_category');
    return t('finance.edit_category');
  };

  // TODO(data-model): the parent-picker here is single-select (one parent
  // per category — the business rule). The underlying form state is still
  // an array for now; we bind ChipGroup.value to parentIds[0] and write
  // back as a length-0-or-1 array. This is intentionally DIFFERENT from
  // FiltersSheet's multi-select category field ("filter by any of these
  // categories"). Do not merge them.
  const selectedParentId = form.parentIds[0] ?? null;
  const handleParentChange = (id: Id<'finance_categories'> | null) => {
    form.setParentIds(id ? [id] : []);
  };

  return (
    <Sheet
      visible={visible}
      onClose={() => {
        form.resetForm();
        onClose();
      }}
      mode="edit"
      title={getTitle()}
      error={form.error ?? null}
      footerActions={{
        cancel: { onPress: onClose },
        ...(isReadOnly
          ? {}
          : {
              save: {
                onPress: () => void form.handleSubmit().then((result) => {
                  if (result) {
                    onSaved?.({ id: result.id, name: form.name });
                    onClose();
                  }
                }),
                label: form.isEditing ? t('common.save') : t('common.create'),
                disabled: form.isSubmitting,
              },
            }),
        ...(showDelete
          ? {
              destructive: {
                onPress: () => void form.handleDelete().then((ok) => ok && onClose()),
                label: form.isDeleting ? t('common.loading') : t('finance.delete_category_action'),
                disabled: form.isDeleting,
              },
            }
          : {}),
      }}
    >
      <SheetSection label={t('finance.category_name')}>
        <Input
          value={form.name}
          onChangeText={form.setName}
          placeholder="Comida"
          editable={!isReadOnly}
        />
      </SheetSection>

      <ColorPickerField
        label={t('finance.category_color')}
        selected={form.color}
        onSelect={form.setColor}
      />

      {filteredParentOptions.length > 0 ? (
        <SheetSection label={t('finance.parent_categories')}>
          <ChipGroup<Id<'finance_categories'>>
            options={filteredParentOptions.map((category) => ({
              value: category.id,
              label: category.id === (form as any).editingCategoryId ? `${category.name} (ésta)` : category.name,
            }))}
            value={selectedParentId}
            onChange={(id) => handleParentChange(id)}
          />
        </SheetSection>
      ) : null}

      {form.isEditing && subcategories.length > 0 ? (
        <SheetSection label={t('finance.subcategories')}>
          <View style={{ gap: 8 }}>
            {subcategories.map((sub) => (
              <Pressable
                key={sub.id}
                onPress={() => onEditSubcategory?.(sub.id)}
                style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
              >
                <ThemedCard style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 10 }}>
                  <Body>{sub.name}</Body>
                  <ChevronRight size={16} color={colors.subtext} />
                </ThemedCard>
              </Pressable>
            ))}
          </View>
        </SheetSection>
      ) : null}

      {form.isEditing && form.isOwned && onAddSubcategory ? (
        <View>
          <Button
            label={`+ ${t('finance.add_subcategory')}`}
            variant="secondary"
            onPress={onAddSubcategory}
            fullWidth
          />
        </View>
      ) : null}
    </Sheet>
  );
}
