import { useTheme } from '@/shared/ui/theme';
import React from 'react';
import { Pressable, View, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';

type IconButtonProps = PressableProps & {
  icon: React.ReactNode;
  tone?: 'neutral' | 'primary' | 'danger' | 'edit';
  tint?: string;
};

export function IconButton({ icon, tone = 'neutral', tint, disabled, className, style, ...props }: IconButtonProps) {
  // useTheme remainder: cloned icon color props take string values, not vars;
  // tint is an arbitrary caller string override; themeName branch + radius
  // tokens are structural, not colors.
  const { tokens, colors, themeName } = useTheme();
  const isModern = themeName !== 'cupcake';
  const resolvedIconColor =
    tone === 'primary' ? colors.primary : tone === 'danger' ? colors.danger : tone === 'edit' ? colors.primary : undefined;
  const resolvedIcon = React.isValidElement(icon) && resolvedIconColor
    ? React.cloneElement(icon as React.ReactElement<{ color?: string }>, { color: resolvedIconColor })
    : icon;

  const toneClass: Record<string, string> = {
    neutral: 'bg-card border-border',
    primary: 'bg-primary-soft border-primary',
    danger: 'bg-action-delete border-danger',
    edit: 'bg-action-edit border-primary',
  };

  const baseStyle = {
    borderRadius: tokens.radius.md,
    borderWidth: isModern ? 1 : 2,
    position: 'relative' as const,
    overflow: 'hidden' as const,
    opacity: disabled ? 0.6 : 1,
  };

  const mergedStyle: StyleProp<ViewStyle> = [baseStyle, tint ? { backgroundColor: tint } : undefined, style as StyleProp<ViewStyle>];

  return (
    <Pressable
      className={`min-h-11 min-w-11 items-center justify-center px-3 ${toneClass[tone]} ${className ?? ''}`}
      disabled={disabled}
      style={mergedStyle}
      accessibilityRole="button"
      {...props}
    >
      {!isModern ? (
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
              borderRadius: tokens.radius.md - 2,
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
              borderRadius: tokens.radius.md - 4,
            }}
          />
        </>
      ) : null}
      {resolvedIcon}
    </Pressable>
  );
}
