import { Caption } from '@/shared/ui/components/Typography';
import { useTheme } from '@/shared/ui/theme';
import { Check } from 'lucide-react-native';
import React from 'react';
import { Pressable, View } from 'react-native';

import { FieldLabel } from './FieldLabel';
import { SHEET_CHIP_ROW_GAP } from './tokens';

const PRESET_COLORS = [
  '#EF4444', '#F97316', '#F59E0B', '#84CC16',
  '#22C55E', '#14B8A6', '#06B6D4', '#3B82F6',
  '#6366F1', '#8B5CF6', '#A855F7', '#EC4899',
  '#78716C', '#6B7280', '#0EA5E9', '#10B981',
];

type ColorPickerFieldProps = {
  label: string;
  selected: string | undefined;
  onSelect: (color: string | undefined) => void;
  colors?: readonly string[];
};

export function ColorPickerField({
  label,
  selected,
  onSelect,
  colors: customColors,
}: ColorPickerFieldProps) {
  const { colors } = useTheme();
  // REMAINDER (Task 02): `colors` below is kept only for the selected-ring
  // `borderColor` on data swatches, which must contrast against arbitrary
  // user-content colors and cannot be a static className. PRESET_COLORS,
  // swatch `backgroundColor: preset`, and the `#fff` Check icon are
  // DATA colors per theming.md §5 Option D — intentionally not theme vars.
  const palette = customColors ?? PRESET_COLORS;

  return (
    <View style={{ gap: 6 }}>
      <FieldLabel>{label}</FieldLabel>
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          columnGap: SHEET_CHIP_ROW_GAP,
          rowGap: SHEET_CHIP_ROW_GAP,
        }}
      >
        <Pressable
          onPress={() => onSelect(undefined)}
          className={`bg-input-bg ${selected === undefined ? 'border-primary' : 'border-border'}`}
          style={{
            width: 36,
            height: 36,
            borderRadius: 18,
            borderWidth: 2,
            alignItems: 'center',
            justifyContent: 'center',
          }}
          accessibilityRole="button"
          accessibilityLabel="Auto"
        >
          <Caption style={{ fontSize: 10 }}>Auto</Caption>
        </Pressable>
        {palette.map((preset) => {
          const isSelected = selected === preset;
          return (
            <Pressable
              key={preset}
              onPress={() => onSelect(preset)}
              style={{
                width: 36,
                height: 36,
                borderRadius: 18,
                backgroundColor: preset,
                borderWidth: isSelected ? 3 : 0,
                borderColor: colors.text,
                alignItems: 'center',
                justifyContent: 'center',
              }}
              accessibilityRole="button"
              accessibilityLabel={`Color ${preset}`}
            >
              {isSelected ? <Check size={16} color="#fff" /> : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
