import { Caption, Micro } from '@/shared/ui/components/Typography';
import { useTheme } from '@/shared/ui/theme';
import { Check, ChevronDown, ChevronUp, Search, X } from 'lucide-react-native';
import React from 'react';
import { Pressable, ScrollView, TextInput, View } from 'react-native';

import { FieldLabel } from './FieldLabel';
import {
  SHEET_CHIP_ROW_GAP,
  SHEET_FIELD_GAP,
  SHEET_PICKER_LIST_MAX_HEIGHT,
} from './tokens';

type ChipOption<T> = {
  value: T;
  label: string;
  leadingDotColor?: string;
  /**
   * Visual indent level (0 = root, 1 = first-level child, etc.). When
   * set, the option row gets a left padding proportional to `depth` so
   * a flat array of hierarchical items can render as a tree. Search
   * still matches by `label` across all depths.
   */
  depth?: number;
};

type PickerFieldSingleProps<T> = {
  /**
   * Optional label rendered above the input. Omit when the field is
   * already wrapped in a SheetSection that supplies the label.
   */
  label?: string;
  value?: T;
  onChange: (value: T | undefined) => void;
  options: ChipOption<T>[];
  placeholder?: string;
  searchable?: boolean;
  maxListHeight?: number;
  emptyLabel?: string;
  multiValue?: undefined;
  onMultiChange?: undefined;
  includeDescendantIds?: undefined;
  noResultsLabel?: string;
};

type PickerFieldMultiProps<T> = {
  /**
   * Optional label rendered above the input. Omit when the field is
   * already wrapped in a SheetSection that supplies the label.
   */
  label?: string;
  value?: undefined;
  onChange?: undefined;
  options: ChipOption<T>[];
  placeholder?: string;
  searchable?: boolean;
  maxListHeight?: number;
  emptyLabel?: string;
  multiValue: T[];
  onMultiChange: (values: T[]) => void;
  includeDescendantIds?: (selectedIds: T[]) => T[];
  noResultsLabel?: string;
};

export type PickerFieldProps<T> = PickerFieldSingleProps<T> | PickerFieldMultiProps<T>;

function compareValues<T>(a: T, b: T): boolean {
  return a === b;
}

export function PickerField<T>(props: PickerFieldProps<T>) {
  const { colors, tokens, themeName } = useTheme();
  // REMAINDER (Task 02): `colors` below is kept only for icon `color` props and
  // `placeholderTextColor`, which take plain color values and cannot be className.
  // `themeName`/`tokens` remain for border-width geometry and radius tokens.
  const isModern = themeName !== 'cupcake';
  const isMulti = (props as PickerFieldMultiProps<T>).multiValue !== undefined;

  const maxListHeight =
    props.maxListHeight ?? SHEET_PICKER_LIST_MAX_HEIGHT;
  const searchable = props.searchable ?? true;

  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');

  React.useEffect(() => {
    if (!open) setQuery('');
  }, [open]);

  const selectedSet = React.useMemo(() => {
    if (!isMulti) {
      const { value } = props as PickerFieldSingleProps<T>;
      return value === undefined ? new Set<T>() : new Set([value]);
    }
    const { multiValue, includeDescendantIds } = props as PickerFieldMultiProps<T>;
    const baseIds = includeDescendantIds ? includeDescendantIds(multiValue) : multiValue;
    return new Set(baseIds);
  }, [isMulti, props]);

  const selectedLabel = React.useMemo(() => {
    if (!isMulti) {
      const { value } = props as PickerFieldSingleProps<T>;
      if (value === undefined) return null;
      const found = props.options.find((o) => compareValues(o.value, value));
      return found?.label ?? null;
    }
    const { multiValue } = props as PickerFieldMultiProps<T>;
    if (multiValue.length === 0) return null;
    if (multiValue.length === 1) {
      const found = props.options.find((o) => compareValues(o.value, multiValue[0]));
      return found?.label ?? null;
    }
    return `${multiValue.length} seleccionados`;
  }, [isMulti, props]);

  const filteredOptions = React.useMemo(() => {
    if (!searchable || query.trim() === '') return props.options;
    const lower = query.toLowerCase();
    return props.options.filter((o) => o.label.toLowerCase().includes(lower));
  }, [props.options, query, searchable]);

  const handleSelect = (value: T) => {
    if (isMulti) {
      const { multiValue, onMultiChange } = props as PickerFieldMultiProps<T>;
      if (multiValue.includes(value)) {
        onMultiChange(multiValue.filter((v) => !compareValues(v, value)));
      } else {
        onMultiChange([...multiValue, value]);
      }
    } else {
      const { onChange } = props as PickerFieldSingleProps<T>;
      onChange(value);
      setOpen(false);
    }
  };

  const handleClear = () => {
    if (isMulti) {
      (props as PickerFieldMultiProps<T>).onMultiChange([]);
    } else {
      (props as PickerFieldSingleProps<T>).onChange(undefined);
    }
  };

  const showValue = selectedLabel !== null;
  const noResultsLabel = props.noResultsLabel ?? 'Sin resultados';

  return (
    <View style={{ gap: 6 }}>
      {props.label ? <FieldLabel>{props.label}</FieldLabel> : null}
      <Pressable
        onPress={() => setOpen((v) => !v)}
        className={`bg-input-bg ${open ? 'border-primary' : 'border-border'}`}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          borderWidth: isModern ? 1 : 1.5,
          borderRadius: tokens.radius.md,
          paddingHorizontal: 12,
          paddingVertical: 11,
          minHeight: 44,
        }}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
      >
        <Caption
          numberOfLines={1}
          color={showValue ? 'text' : 'subtext'}
          style={{
            flex: 1,
            fontWeight: showValue ? '600' : '500',
          }}
        >
          {selectedLabel ?? (props.placeholder ?? 'Seleccionar')}
        </Caption>
        {showValue ? (
          <Pressable
            onPress={(e) => {
              e.stopPropagation();
              handleClear();
            }}
            hitSlop={8}
            style={{ padding: 4 }}
            accessibilityLabel="Limpiar selección"
          >
            <X size={14} color={colors.subtext} />
          </Pressable>
        ) : null}
        {open ? (
          <ChevronUp size={18} color={colors.subtext} />
        ) : (
          <ChevronDown size={18} color={colors.subtext} />
        )}
      </Pressable>

      {open ? (
        <View
          className="border-border bg-input-bg"
          style={{
            borderWidth: 1,
            borderRadius: tokens.radius.md,
            overflow: 'hidden',
          }}
        >
          {searchable ? (
            <View
              className="border-b border-border"
              style={{
                flexDirection: 'row',
                alignItems: 'center',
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
          ) : null}
          <ScrollView
            style={{ maxHeight: maxListHeight }}
            keyboardShouldPersistTaps="always"
            nestedScrollEnabled
            showsVerticalScrollIndicator={false}
          >
            {filteredOptions.length === 0 ? (
              <View style={{ padding: 12 }}>
                <Micro style={{ opacity: 0.7 }}>{noResultsLabel}</Micro>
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
                      className={selected ? 'bg-primary-soft' : undefined}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: SHEET_FIELD_GAP,
                        paddingLeft: 8 + depth * 18,
                        paddingRight: 8,
                        paddingVertical: 10,
                        borderRadius: tokens.radius.sm,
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
                        color={selected ? 'primary' : 'text'}
                        style={{
                          flex: 1,
                          fontWeight: selected ? '700' : '500',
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
            <View style={{ height: SHEET_CHIP_ROW_GAP }} />
          </ScrollView>
          {isMulti ? (
            <View
              className="border-t border-border"
              style={{
                flexDirection: 'row',
                padding: 8,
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
                onPress={() => setOpen(false)}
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
        </View>
      ) : null}
    </View>
  );
}
