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
  // useTheme remainder: themeName branch + radius tokens are structural, not
  // colors; selectedBackgroundColor is an arbitrary caller string prop, not a var.
  const { tokens, themeName } = useTheme();
  const isModern = themeName !== 'cupcake';

  const baseStyle: ViewStyle = {
    borderWidth: isModern ? 1 : 2,
    borderRadius: tokens.radius.xl,
    paddingHorizontal: 12,
    paddingVertical: 8,
    position: 'relative',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  } as ViewStyle;

  const toneClass = selected ? 'border-primary bg-action-edit' : 'border-border bg-card';

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      {...({ 'aria-pressed': selected } as const)}
      className={toneClass}
      style={[baseStyle, selected && selectedBackgroundColor ? { backgroundColor: selectedBackgroundColor } : undefined, style]}
      {...props}
    >
      {!isModern && (
        <>
          <View
            className="border-border"
            style={{
              pointerEvents: 'none',
              position: 'absolute',
              top: 2,
              right: 2,
              bottom: 2,
              left: 2,
              borderWidth: 1,
              borderRadius: tokens.radius.xl - 2,
            }}
          />
          <View
            className="border-outline-variant"
            style={{
              pointerEvents: 'none',
              position: 'absolute',
              top: 4,
              right: 4,
              bottom: 4,
              left: 4,
              borderWidth: 1,
              borderRadius: tokens.radius.xl - 4,
            }}
          />
        </>
      )}
      {typeof children === 'string' || typeof children === 'number' ? (
        <Caption className="text-text" style={{ fontWeight: '600' }}>{children}</Caption>
      ) : (
        children
      )}
    </Pressable>
  );
}
