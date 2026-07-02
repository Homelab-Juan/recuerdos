import { t } from '@/i18n';
import { Body, Button, Input, ThemedCard } from '@/shared/ui/components';
import { useTheme } from '@/shared/ui/theme';
import { ChevronRight } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, View, useWindowDimensions } from 'react-native';

import type { Id } from '@/lib/convex/queries';
import { ColorPickerField } from '@/shared/ui/components/sheets/ColorPickerField';
import { EntityPickerField } from '@/shared/ui/components/sheets/EntityPickerField';
import { PickerSheet } from '@/shared/ui/components/sheets/PickerSheet';
import { Sheet } from '@/shared/ui/components/sheets/Sheet';
import { SheetSection } from '@/shared/ui/components/sheets/SheetSection';
import type { UseCategoryFormReturn } from '../../hooks/useCategoryForm';

type CategoryOption = {
  id: Id<'finance_categories'>;
  name: string;
  parentIds?: Id<'finance_categories'>[];
  color?: string;
  depth?: number;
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
  const { height: windowHeight } = useWindowDimensions();
  const isReadOnly = form.isEditing && !form.isOwned;
  const showDelete = form.isEditing && form.isOwned;
  const sheetMaxHeight = Math.max(420, Math.floor(windowHeight * 0.82));

  const filteredParentOptions = parentOptions.filter(
    (opt) => opt.id !== form.editingCategoryId,
  );

  const subcategories = form.isEditing
    ? parentOptions.filter((opt) => opt.parentIds && opt.parentIds.includes(form.editingCategoryId!))
    : [];

  const getTitle = () => {
    if (!form.isEditing) return t('finance.add_category');
    if (isReadOnly) return t('finance.shared_category');
    return t('finance.edit_category');
  };

  const selectedParentId = form.parentIds[0] ?? null;
  const handleParentChange = (id: Id<'finance_categories'> | null) => {
    form.setParentIds(id ? [id] : []);
  };

  const [showParentPicker, setShowParentPicker] = useState(false);

  const selectedParentLabel = useMemo(() => {
    if (!selectedParentId) return null;
    const found = filteredParentOptions.find((o) => o.id === selectedParentId);
    return found?.name ?? null;
  }, [selectedParentId, filteredParentOptions]);

  const pickerOptions = useMemo(
    () =>
      filteredParentOptions.map((cat) => ({
        value: cat.id,
        label: cat.name,
        depth: cat.depth ?? 0,
        leadingDotColor: cat.color,
      })),
    [filteredParentOptions],
  );

  return (
    <Sheet
      visible={visible}
      onClose={() => {
        form.resetForm();
        onClose();
      }}
      mode="edit"
      title={getTitle()}
      maxHeight={sheetMaxHeight}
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
        <>
          <SheetSection label={t('finance.parent_categories').toUpperCase()}>
            <EntityPickerField
              selectedLabel={selectedParentLabel}
              placeholder={t('finance.no_parent')}
              onPress={() => setShowParentPicker(true)}
              onClear={() => form.setParentIds([])}
            />
          </SheetSection>
          <PickerSheet<Id<'finance_categories'>>
            visible={showParentPicker}
            onClose={() => setShowParentPicker(false)}
            title={t('finance.parent_categories')}
            options={pickerOptions}
            value={selectedParentId ?? undefined}
            onChange={(value) => {
              handleParentChange(value ?? null);
              setShowParentPicker(false);
            }}
          />
        </>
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
