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
  const isModern = themeName === 'modern';
  const showValue = selectedLabel !== null;

  return (
    <Pressable
      onPress={() => { Keyboard.dismiss(); onPress(); }}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        borderWidth: isModern ? 1 : 1.5,
        borderColor: colors.border,
        borderRadius: tokens.radius.md,
        backgroundColor: colors.inputBg,
        paddingHorizontal: 12,
        paddingVertical: 11,
        minHeight: 44,
      }}
      accessibilityRole="button"
    >
      <Caption
        numberOfLines={1}
        style={{
          flex: 1,
          color: showValue ? colors.text : colors.subtext,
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
