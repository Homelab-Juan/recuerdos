import { Caption, Micro } from '@/shared/ui/components/Typography';
import { useTheme } from '@/shared/ui/theme';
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
  /** Optional right-aligned caption (e.g. account balances). */
  rightLabel?: string;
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
  // REMAINDER (Task 02): `colors` below is kept only for icon `color` props,
  // `placeholderTextColor`, and data colors (`leadingDotColor` user content).
  const isModern = themeName !== 'cupcake';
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
            className="border-border bg-card"
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              borderWidth: isModern ? 1 : 1.5,
              borderRadius: tokens.radius.md,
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
              className="text-text"
              style={{ flex: 1, fontSize: 14, paddingVertical: 4 }}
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
          <View style={{ padding: 16 }}>
            <Micro style={{ opacity: 0.7 }}>{props.noResultsLabel ?? 'Sin resultados'}</Micro>
          </View>
        ) : (
          <View>
            {filteredOptions.map((option, index) => {
              const selected = selectedSet.has(option.value);
              const depth = option.depth ?? 0;
              const isChild = depth > 0;
              const isLast = index === filteredOptions.length - 1;
              return (
                <Pressable
                  key={String(option.value)}
                  onPress={() => handleSelect(option.value)}
                  className={`${selected ? 'bg-primary-soft' : ''} ${isLast ? '' : 'border-b border-border'}`}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: SHEET_FIELD_GAP,
                    paddingLeft: 16 + depth * 16,
                    paddingRight: 16,
                    paddingVertical: 12,
                  }}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                >
                  <View
                    style={{
                      flex: 1,
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: SHEET_FIELD_GAP,
                    }}
                  >
                    {option.leadingDotColor ? (
                      <View
                        style={{
                          width: 4,
                          height: 16,
                          borderRadius: 2,
                          backgroundColor: option.leadingDotColor,
                        }}
                      />
                    ) : null}
                    <Caption
                      numberOfLines={1}
                      color={selected ? 'primary' : isChild ? 'subtext' : 'text'}
                      style={{
                        flex: 1,
                        fontWeight: selected ? '700' : isChild ? '400' : '600',
                      }}
                    >
                      {option.label}
                    </Caption>
                  </View>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    {option.rightLabel ? (
                      <Caption
                        numberOfLines={1}
                        color={selected ? 'primary' : 'subtext'}
                        style={{
                          fontVariant: ['tabular-nums'],
                          fontWeight: '500',
                        }}
                      >
                        {option.rightLabel}
                      </Caption>
                    ) : null}
                    {selected ? <Check size={16} color={colors.primary} /> : null}
                  </View>
                </Pressable>
              );
            })}
          </View>
        )}
      </ScrollView>

      {hasAddNew ? (
        <Pressable
          onPress={props.onAddNew}
          className="border-t border-border"
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: SHEET_FIELD_GAP,
            paddingHorizontal: 16,
            paddingVertical: 14,
          }}
          accessibilityRole="button"
        >
          {/* REMAINDER (Task 02): icon/text color prop with defensive fallback —
              cannot be expressed as a single static className. */}
          <Plus size={16} color={colors.primary ?? colors.text} />
          <Caption
            color="primary"
            style={{
              fontWeight: '600',
            }}
          >
            {props.addLabel}
          </Caption>
        </Pressable>
      ) : null}

      {isMulti ? (
        <View
          className="border-t border-border"
          style={{
            flexDirection: 'row',
            paddingHorizontal: 16,
            paddingVertical: 12,
            gap: SHEET_FIELD_GAP,
          }}
        >
          <Pressable
            onPress={handleClear}
            className="border-border bg-background"
            style={{
              flex: 1,
              paddingVertical: 10,
              alignItems: 'center',
              borderRadius: tokens.radius.md,
              borderWidth: 1,
            }}
          >
            <Caption style={{ fontWeight: '600' }}>Limpiar</Caption>
          </Pressable>
          <Pressable
            onPress={props.onClose}
            className="border-primary bg-primary-soft"
            style={{
              flex: 1,
              paddingVertical: 10,
              alignItems: 'center',
              borderRadius: tokens.radius.md,
              borderWidth: 1,
            }}
          >
            <Caption style={{ fontWeight: '700' }}>Listo</Caption>
          </Pressable>
        </View>
      ) : null}
    </Sheet>
  );
}
