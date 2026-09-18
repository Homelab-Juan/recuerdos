import { Caption } from '@/shared/ui/components/Typography';
import { useTheme } from '@/shared/ui/theme';
import { ChevronDown, X } from 'lucide-react-native';
import React from 'react';
import { Keyboard, Pressable, View } from 'react-native';

export type EntityPickerFieldProps = {
  selectedLabel: string | null;
  placeholder?: string;
  onPress: () => void;
  onClear?: () => void;
};

export function EntityPickerField({
  selectedLabel,
  placeholder = 'Seleccionar',
  onPress,
  onClear,
}: EntityPickerFieldProps) {
  const { colors, tokens, themeName } = useTheme();
  // REMAINDER (Task 02): `colors` below is kept only for icon `color` props,
  // which take plain color values and cannot be className.
  const isModern = themeName !== 'cupcake';
  const showValue = selectedLabel !== null;

  return (
    <Pressable
      onPress={() => { Keyboard.dismiss(); onPress(); }}
      className="border-border bg-input-bg"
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
    >
      <Caption
        numberOfLines={1}
        color={showValue ? 'text' : 'subtext'}
        style={{
          flex: 1,
          fontWeight: showValue ? '600' : '500',
        }}
      >
        {selectedLabel ?? placeholder}
      </Caption>
      {showValue && onClear ? (
        <Pressable
          onPress={(e) => {
            e.stopPropagation();
            onClear();
          }}
          hitSlop={8}
          style={{ padding: 4 }}
          accessibilityLabel="Limpiar selección"
        >
          <X size={14} color={colors.subtext} />
        </Pressable>
      ) : null}
      <ChevronDown size={18} color={colors.subtext} />
    </Pressable>
  );
}
