import { Caption } from '@/shared/ui/components/Typography';
import { useTheme } from '@/shared/ui/theme';
import React from 'react';
import { Pressable, View, type ViewStyle } from 'react-native';

import { FieldLabel } from './FieldLabel';
import { SHEET_CHIP_MAX_WIDTH, SHEET_CHIP_ROW_GAP } from './tokens';

type ChipOption<T> = {
  value: T;
  label: string;
  leadingDotColor?: string;
};

export type { ChipOption };

type ChipGroupSingleProps<T> = {
  label?: string;
  options: ChipOption<T>[];
  value?: T;
  onChange?: (value: T) => void;
  multiValue?: undefined;
  onMultiChange?: undefined;
  size?: 'sm' | 'md';
  selectedTint?: string;
  selectedBorderColor?: string;
  maxWidth?: number;
  numberOfLines?: number;
  emptyLabel?: string;
  style?: ViewStyle;
};

type ChipGroupMultiProps<T> = {
  label?: string;
  options: ChipOption<T>[];
  value?: undefined;
  onChange?: undefined;
  multiValue: T[];
  onMultiChange: (values: T[]) => void;
  size?: 'sm' | 'md';
  selectedTint?: string;
  selectedBorderColor?: string;
  maxWidth?: number;
  numberOfLines?: number;
  emptyLabel?: string;
  style?: ViewStyle;
};

export type ChipGroupProps<T> = ChipGroupSingleProps<T> | ChipGroupMultiProps<T>;

export function ChipGroup<T>(props: ChipGroupProps<T>) {
  const { colors } = useTheme();
  // REMAINDER (Task 02): `colors` below is kept for (a) the selected chip
  // border, which resolves from user-overridable `selectedTint` /
  // `selectedBorderColor` props and cannot be a static className; (b) the
  // default selected tint overlay (`colors.primary` at 0.12 opacity — no
  // pixel-equivalent opacity-modifier utility); (c) `leadingDotColor` data
  // dots per theming.md §5 Option D.
  const {
    label,
    options,
    size = 'sm',
    selectedTint,
    selectedBorderColor,
    maxWidth = SHEET_CHIP_MAX_WIDTH,
    numberOfLines = 1,
    emptyLabel,
    style,
  } = props;

  const isMulti = (props as ChipGroupMultiProps<T>).multiValue !== undefined;
  const selectedSet = React.useMemo(() => {
    if (!isMulti) return null;
    return new Set((props as ChipGroupMultiProps<T>).multiValue);
  }, [isMulti, props]);

  const isSelected = (value: T): boolean => {
    if (isMulti) {
      return selectedSet!.has(value);
    }
    return (props as ChipGroupSingleProps<T>).value === value;
  };

  const handlePress = (value: T) => {
    if (isMulti) {
      const { multiValue, onMultiChange } = props as ChipGroupMultiProps<T>;
      if (multiValue.includes(value)) {
        onMultiChange(multiValue.filter((v) => v !== value));
      } else {
        onMultiChange([...multiValue, value]);
      }
    } else {
      const { onChange } = props as ChipGroupSingleProps<T>;
      onChange?.(value);
    }
  };

  const chipMinHeight = size === 'md' ? 44 : 32;
  const chipPaddingHorizontal = size === 'md' ? 14 : 10;
  const chipPaddingVertical = size === 'md' ? 8 : 6;

  const hasSelectedTint = selectedTint !== undefined;
  const baseSelectedTint = selectedTint;
  const baseSelectedBorder = selectedBorderColor ?? selectedTint ?? colors.primary;

  return (
    <View style={{ gap: 6 }}>
      {label ? <FieldLabel>{label}</FieldLabel> : null}
      {options.length > 0 ? (
        <View
          style={[
            {
              flexDirection: 'row',
              flexWrap: 'wrap',
              columnGap: SHEET_CHIP_ROW_GAP,
              rowGap: SHEET_CHIP_ROW_GAP,
            },
            style,
          ]}
        >
          {options.map((option) => {
            const selected = isSelected(option.value);
            return (
              <Pressable
                key={String(option.value)}
                onPress={() => handlePress(option.value)}
                className="bg-card"
                style={{
                  minHeight: chipMinHeight,
                  paddingHorizontal: chipPaddingHorizontal,
                  paddingVertical: chipPaddingVertical,
                  maxWidth,
                  borderRadius: 999,
                  borderWidth: 1.5,
                  borderColor: selected ? baseSelectedBorder : colors.border,
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexDirection: 'row',
                  gap: 6,
                  overflow: 'hidden',
                }}
                accessibilityRole="button"
                accessibilityState={{ selected }}
              >
                {selected && !hasSelectedTint ? (
                  <View
                    style={{
                      pointerEvents: 'none',
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      right: 0,
                      bottom: 0,
                      backgroundColor: colors.primary,
                      opacity: 0.12,
                    }}
                  />
                ) : null}
                {selected && hasSelectedTint ? (
                  <View
                    style={{
                      pointerEvents: 'none',
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      right: 0,
                      bottom: 0,
                      backgroundColor: baseSelectedTint,
                    }}
                  />
                ) : null}
                {option.leadingDotColor ? (
                  <View
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: 4,
                      backgroundColor: option.leadingDotColor,
                    }}
                  />
                ) : null}
                <Caption
                  numberOfLines={numberOfLines}
                  style={{
                    fontWeight: selected ? '700' : '500',
                    flexShrink: 1,
                  }}
                >
                  {option.label}
                </Caption>
              </Pressable>
            );
          })}
        </View>
      ) : emptyLabel ? (
        <Caption color="subtext">{emptyLabel}</Caption>
      ) : null}
    </View>
  );
}
