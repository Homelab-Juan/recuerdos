import { t } from '@/i18n';
import { Body, Button, Caption, Input, Micro, SharedEditorModal, ThemedCard } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { Alert, Pressable, TextInput, useWindowDimensions, View } from 'react-native';

import type { Id } from '@/lib/convex/queries';
import type { UseCategoryFormReturn } from '../../hooks/useCategoryForm';

type CategoryOption = {
  id: Id<'finance_categories'>;
  name: string;
  parentIds?: Id<'finance_categories'>[];
};

const PRESET_COLORS = [
  '#EF4444', '#F97316', '#F59E0B', '#84CC16',
  '#22C55E', '#14B8A6', '#06B6D4', '#3B82F6',
  '#6366F1', '#8B5CF6', '#A855F7', '#EC4899',
  '#78716C', '#6B7280', '#0EA5E9', '#10B981',
];

type CategoryFormModalProps = {
  visible: boolean;
  onClose: () => void;
  form: UseCategoryFormReturn;
  parentOptions: CategoryOption[];
  onEditSubcategory?: (categoryId: Id<'finance_categories'>) => void;
  onAddSubcategory?: () => void;
};

function ColorPicker({ selected, onSelect }: { selected: string | undefined; onSelect: (color: string | undefined) => void }) {
  const { colors } = useTheme();

  return (
    <View style={{ gap: 8 }}>
      <Body color="subtext">{t('finance.category_color')}</Body>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        <Pressable
          onPress={() => onSelect(undefined)}
          style={({ pressed }) => ({
            width: 36,
            height: 36,
            borderRadius: 18,
            borderWidth: 2,
            borderColor: selected === undefined ? colors.primary : colors.border,
            backgroundColor: colors.card,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: pressed ? 0.7 : 1,
          })}
        >
          <Caption style={{ fontSize: 10 }}>Auto</Caption>
        </Pressable>
        {PRESET_COLORS.map((presetColor) => {
          const isSelected = selected === presetColor;
          return (
            <Pressable
              key={presetColor}
              onPress={() => onSelect(presetColor)}
              style={({ pressed }) => ({
                width: 36,
                height: 36,
                borderRadius: 18,
                backgroundColor: presetColor,
                borderWidth: isSelected ? 3 : 0,
                borderColor: colors.text,
                opacity: pressed ? 0.7 : 1,
              })}
            />
          );
        })}
      </View>
    </View>
  );
}

export function CategoryFormModal({ visible, onClose, form, parentOptions, onEditSubcategory, onAddSubcategory }: CategoryFormModalProps) {
  const { colors } = useTheme();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const horizontalPadding = Math.max(12, Math.min(24, Math.round(windowWidth * 0.05)));
  const verticalPadding = 12;
  const sheetWidth = Math.min(560, Math.max(320, windowWidth - horizontalPadding * 2));
  const sheetMaxHeight = Math.max(360, windowHeight - 24);

  const isReadOnly = form.isEditing && !form.isOwned;

  const filteredParentOptions = parentOptions.filter(
    (opt) => opt.id !== (form as any).editingCategoryId,
  );

  const hasParentOptions = parentOptions.length > 0;

  const subcategories = form.isEditing
    ? parentOptions.filter((opt) => opt.parentIds && opt.parentIds.includes((form as any).editingCategoryId))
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

  const toggleParent = (parentId: Id<'finance_categories'>) => {
    if (isReadOnly) return;
    const current = form.parentIds;
    if (current.includes(parentId)) {
      form.setParentIds(current.filter((id) => id !== parentId));
    } else {
      form.setParentIds([...current, parentId]);
    }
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

      <ColorPicker
        selected={form.color}
        onSelect={form.setColor}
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

      {hasParentOptions && (
        <View style={{ gap: 8 }}>
          <Body color="subtext">{t('finance.parent_categories')}</Body>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {parentOptions.map((category) => {
              const isSelf = category.id === (form as any).editingCategoryId;
              const isSelected = !isSelf && form.parentIds.includes(category.id);
              return (
                <Pressable
                  key={category.id}
                  onPress={() => !isSelf && toggleParent(category.id)}
                  style={({ pressed }) => ({
                    paddingHorizontal: 14,
                    paddingVertical: 8,
                    borderRadius: 20,
                    borderWidth: 1,
                    borderColor: isSelf ? colors.border : isSelected ? colors.primary : colors.border,
                    backgroundColor: isSelf ? colors.card : isSelected ? colors.primarySoft ?? colors.card : colors.card,
                    opacity: (isSelf || pressed) ? 0.5 : 1,
                  })}
                >
                  <Caption style={{ color: isSelf ? colors.subtext : isSelected ? colors.primary : colors.text, fontWeight: isSelected ? '700' : '500' }}>
                    {category.name}{isSelf ? ' (ésta)' : ''}
                  </Caption>
                </Pressable>
              );
            })}
          </View>
        </View>
      )}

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
