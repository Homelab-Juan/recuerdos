import { Caption } from '@/shared/ui/components/Typography';
import { useTheme } from '@/shared/ui/theme';
import React from 'react';
import { Pressable, View, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';

type ChipProps = PressableProps & {
  children?: React.ReactNode;
  selected?: boolean;
  selectedBackgroundColor?: string;
  style?: StyleProp<ViewStyle>;
};

export function Chip({ children, selected = false, selectedBackgroundColor, style, ...props }: ChipProps) {
  const { colors, tokens, themeName } = useTheme();
  const isModern = themeName === 'modern';

  const baseStyle: ViewStyle = {
    borderWidth: isModern ? 1 : 2,
    borderColor: selected ? colors.primary : colors.border,
    backgroundColor: selected ? (selectedBackgroundColor ?? colors.actionEdit) : colors.card,
    borderRadius: tokens.radius.xl,
    paddingHorizontal: 12,
    paddingVertical: 8,
    position: 'relative',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  } as ViewStyle;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      {...({ 'aria-pressed': selected } as const)}
      style={[baseStyle, style]}
      {...props}
    >
      {!isModern && (
        <>
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              top: 2,
              right: 2,
              bottom: 2,
              left: 2,
              borderWidth: 1,
              borderColor: colors.border,
              borderRadius: tokens.radius.xl - 2,
            }}
          />
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              top: 4,
              right: 4,
              bottom: 4,
              left: 4,
              borderWidth: 1,
              borderColor: colors.outlineVariant ?? colors.border,
              borderRadius: tokens.radius.xl - 4,
            }}
          />
        </>
      )}
      {typeof children === 'string' || typeof children === 'number' ? (
        <Caption style={{ color: colors.text, fontWeight: '600' }}>{children}</Caption>
      ) : (
        children
      )}
    </Pressable>
  );
}
