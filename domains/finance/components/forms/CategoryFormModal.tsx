import { t } from '@/i18n';
import { Body, Button, Input, ThemedCard } from '@/shared/ui/components';
import { useTheme } from '@/shared/ui/theme';
import { useConfirm } from '@/shared/ui/components/sheets/ConfirmDialogProvider';
import { ChevronRight } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, View, useWindowDimensions } from 'react-native';

import type { CategoryId } from '@/lib/types/branded';
import { ColorPickerField } from '@/shared/ui/components/sheets/ColorPickerField';
import { EntityPickerField } from '@/shared/ui/components/sheets/EntityPickerField';
import { PickerSheet } from '@/shared/ui/components/sheets/PickerSheet';
import { Sheet } from '@/shared/ui/components/sheets/Sheet';
import { SheetSection } from '@/shared/ui/components/sheets/SheetSection';
import type { UseCategoryFormReturn } from '../../hooks/useCategoryForm';

type CategoryOption = {
  id: string;
  name: string;
  parentIds?: string[];
  color?: string;
  depth?: number;
};

type CategoryFormModalProps = {
  visible: boolean;
  onClose: () => void;
  form: UseCategoryFormReturn;
  parentOptions: CategoryOption[];
  onEditSubcategory?: (categoryId: CategoryId) => void;
  onAddSubcategory?: () => void;
  onSaved?: (category: { id: string; name: string }) => void;
};

export function CategoryFormModal({ visible, onClose, form, parentOptions, onEditSubcategory, onAddSubcategory, onSaved }: CategoryFormModalProps) {
  const { showConfirm } = useConfirm();
  // useTheme remainder: lucide icon `color` prop takes a plain string, not a className.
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
  const handleParentChange = (id: string | null) => {
    form.setParentIds(id ? [id as CategoryId] : []);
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
          ...(showDelete
            ? {
                destructive: {
                  onPress: () => {
                    showConfirm({
                      title: t('finance.delete_category_title'),
                      message: t('finance.delete_category_confirm'),
                      confirmLabel: t('finance.delete_category_action'),
                      destructive: true,
                      onConfirm: async () => {
                        const ok = await form.handleDelete();
                        if (ok) onClose();
                      },
                    });
                  },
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
          <PickerSheet<string>
            visible={showParentPicker}
            searchable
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
                onPress={() => onEditSubcategory?.(sub.id as CategoryId)}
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
