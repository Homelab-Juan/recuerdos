import { Caption, Micro } from '@/ui/components/Typography';
import { useTheme } from '@/ui/theme';
import { Check, Plus, Search } from 'lucide-react-native';
import React from 'react';
import { Pressable, ScrollView, TextInput, View } from 'react-native';

import { Sheet } from './Sheet';
import { SheetSection } from './SheetSection';
import {
  SHEET_FIELD_GAP,
  SHEET_PICKER_LIST_MAX_HEIGHT,
} from './tokens';

type PickerSheetOption<T> = {
  value: T;
  label: string;
  leadingDotColor?: string;
  depth?: number;
};

export type PickerSheetSingleProps<T> = {
  visible: boolean;
  title: string;
  onClose: () => void;
  options: PickerSheetOption<T>[];
  value?: T;
  onChange: (value: T | undefined) => void;
  multiValue?: undefined;
  onMultiChange?: undefined;
  addLabel?: string;
  onAddNew?: () => void;
  searchable?: boolean;
  noResultsLabel?: string;
};

export type PickerSheetMultiProps<T> = {
  visible: boolean;
  title: string;
  onClose: () => void;
  options: PickerSheetOption<T>[];
  value?: undefined;
  onChange?: undefined;
  multiValue: T[];
  onMultiChange: (values: T[]) => void;
  includeDescendantIds?: (selectedIds: T[]) => T[];
  addLabel?: string;
  onAddNew?: () => void;
  searchable?: boolean;
  noResultsLabel?: string;
};

export type PickerSheetProps<T> = PickerSheetSingleProps<T> | PickerSheetMultiProps<T>;

function compareValues<T>(a: T, b: T): boolean {
  return a === b;
}

export function PickerSheet<T>(props: PickerSheetProps<T>) {
  const { colors, tokens, themeName } = useTheme();
  const isModern = themeName === 'modern';
  const isMulti = (props as PickerSheetMultiProps<T>).multiValue !== undefined;

  const [query, setQuery] = React.useState('');

  React.useEffect(() => {
    if (!props.visible) setQuery('');
  }, [props.visible]);

  const selectedSet = React.useMemo(() => {
    if (!isMulti) {
      const { value } = props as PickerSheetSingleProps<T>;
      return value === undefined ? new Set<T>() : new Set([value]);
    }
    const { multiValue, includeDescendantIds: expand } = props as PickerSheetMultiProps<T>;
    const ids = expand ? expand(multiValue) : multiValue;
    return new Set(ids);
  }, [isMulti, props]);

  const filteredOptions = React.useMemo(() => {
    if (!props.searchable || query.trim() === '') return props.options;
    const lower = query.toLowerCase();
    return props.options.filter((o) => o.label.toLowerCase().includes(lower));
  }, [props.options, query, props.searchable]);

  const handleSelect = (selectedValue: T) => {
    if (isMulti) {
      const { multiValue, onMultiChange } = props as PickerSheetMultiProps<T>;
      if (multiValue.includes(selectedValue)) {
        onMultiChange(multiValue.filter((v) => !compareValues(v, selectedValue)));
      } else {
        onMultiChange([...multiValue, selectedValue]);
      }
    } else {
      const { onChange, onClose } = props as PickerSheetSingleProps<T>;
      onChange(selectedValue);
      onClose();
    }
  };

  const handleClear = () => {
    if (isMulti) {
      (props as PickerSheetMultiProps<T>).onMultiChange([]);
    }
  };

  const hasAddNew = !!props.addLabel && !!props.onAddNew;

  return (
    <Sheet
      visible={props.visible}
      onClose={props.onClose}
      mode="list"
      title={props.title}
      scrollable={false}
      maxBodyHeight={480}
      footerActions={{
        actions: [{ label: 'Cerrar', onPress: props.onClose, variant: 'secondary' }],
      }}
    >
      {props.searchable ? (
        <SheetSection>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              borderWidth: isModern ? 1 : 1.5,
              borderColor: colors.border,
              borderRadius: tokens.radius.md,
              backgroundColor: colors.card,
              paddingHorizontal: 12,
              paddingVertical: 8,
              gap: 8,
            }}
          >
            <Search size={14} color={colors.subtext} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Buscar..."
              placeholderTextColor={colors.subtext}
              style={{ flex: 1, color: colors.text, fontSize: 14, paddingVertical: 4 }}
              autoCorrect={false}
              autoCapitalize="none"
            />
          </View>
        </SheetSection>
      ) : null}

      <ScrollView
        style={{ maxHeight: SHEET_PICKER_LIST_MAX_HEIGHT }}
        keyboardShouldPersistTaps="always"
        nestedScrollEnabled
        showsVerticalScrollIndicator={false}
      >
        {filteredOptions.length === 0 && !hasAddNew ? (
          <View style={{ padding: 12 }}>
            <Micro style={{ opacity: 0.7 }}>{props.noResultsLabel ?? 'Sin resultados'}</Micro>
          </View>
        ) : (
          <View style={{ padding: 4, gap: 2 }}>
            {filteredOptions.map((option) => {
              const selected = selectedSet.has(option.value);
              const depth = option.depth ?? 0;
              return (
                <Pressable
                  key={String(option.value)}
                  onPress={() => handleSelect(option.value)}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: SHEET_FIELD_GAP,
                    paddingLeft: 8 + depth * 18,
                    paddingRight: 8,
                    paddingVertical: 10,
                    borderRadius: tokens.radius.sm,
                    backgroundColor: selected ? colors.primarySoft : 'transparent',
                  }}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                >
                  {option.leadingDotColor ? (
                    <View
                      style={{
                        width: 10,
                        height: 10,
                        borderRadius: 5,
                        backgroundColor: option.leadingDotColor,
                      }}
                    />
                  ) : null}
                  <Caption
                    numberOfLines={1}
                    style={{
                      flex: 1,
                      fontWeight: selected ? '700' : '500',
                      color: selected ? colors.primary : colors.text,
                    }}
                  >
                    {option.label}
                  </Caption>
                  {selected ? <Check size={14} color={colors.primary} /> : null}
                </Pressable>
              );
            })}
          </View>
        )}
        {hasAddNew ? (
          <Pressable
            onPress={props.onAddNew}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: SHEET_FIELD_GAP,
              paddingHorizontal: 8,
              paddingVertical: 12,
              borderTopWidth: 1,
              borderTopColor: colors.border,
              marginTop: 4,
            }}
            accessibilityRole="button"
          >
            <Plus size={16} color={colors.primary ?? colors.text} />
            <Caption
              style={{
                fontWeight: '600',
                color: colors.primary ?? colors.text,
              }}
            >
              {props.addLabel}
            </Caption>
          </Pressable>
        ) : null}
        {isMulti ? (
          <View
            style={{
              flexDirection: 'row',
              borderTopWidth: 1,
              borderColor: colors.border,
              padding: 8,
              gap: SHEET_FIELD_GAP,
              marginTop: 4,
            }}
          >
            <Pressable
              onPress={handleClear}
              style={{
                flex: 1,
                paddingVertical: 10,
                alignItems: 'center',
                borderRadius: tokens.radius.md,
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: colors.background,
              }}
            >
              <Caption style={{ fontWeight: '600' }}>Limpiar</Caption>
            </Pressable>
            <Pressable
              onPress={props.onClose}
              style={{
                flex: 1,
                paddingVertical: 10,
                alignItems: 'center',
                borderRadius: tokens.radius.md,
                borderWidth: 1,
                borderColor: colors.primary,
                backgroundColor: colors.primarySoft,
              }}
            >
              <Caption style={{ fontWeight: '700' }}>Listo</Caption>
            </Pressable>
          </View>
        ) : null}
        <View style={{ height: 8 }} />
      </ScrollView>
    </Sheet>
  );
}
