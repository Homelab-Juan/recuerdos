import { useTheme } from '@/shared/ui/theme';
import React from 'react';
import { Pressable, View, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';

type IconButtonProps = PressableProps & {
  icon: React.ReactNode;
  tone?: 'neutral' | 'primary' | 'danger' | 'edit';
  tint?: string;
};

export function IconButton({ icon, tone = 'neutral', tint, disabled, className, style, ...props }: IconButtonProps) {
  const { tokens, colors, themeName } = useTheme();
  const isModern = themeName === 'modern';
  const resolvedIconColor =
    tone === 'primary' ? colors.primary : tone === 'danger' ? colors.danger : tone === 'edit' ? colors.primary : undefined;
  const resolvedIcon = React.isValidElement(icon) && resolvedIconColor
    ? React.cloneElement(icon as React.ReactElement<{ color?: string }>, { color: resolvedIconColor })
    : icon;

  const toneBg: Record<string, string> = {
    neutral: colors.card,
    primary: colors.primarySoft,
    danger: colors.actionDelete,
    edit: colors.actionEdit,
  };

  const toneBorder: Record<string, string> = {
    neutral: colors.border,
    primary: colors.primary,
    danger: colors.danger,
    edit: colors.primary,
  };

  const baseStyle = {
    borderRadius: tokens.radius.md,
    borderWidth: isModern ? 1 : 2,
    backgroundColor: tint ?? toneBg[tone],
    borderColor: toneBorder[tone],
    position: 'relative' as const,
    overflow: 'hidden' as const,
    opacity: disabled ? 0.6 : 1,
  };

  const mergedStyle: StyleProp<ViewStyle> = [baseStyle, style as StyleProp<ViewStyle>];

  return (
    <Pressable
      className={`min-h-11 min-w-11 items-center justify-center px-3 ${className ?? ''}`}
      disabled={disabled}
      style={mergedStyle}
      accessibilityRole="button"
      {...props}
    >
      {!isModern ? (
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
              borderRadius: tokens.radius.md - 2,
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
              borderRadius: tokens.radius.md - 4,
            }}
          />
        </>
      ) : null}
      {resolvedIcon}
    </Pressable>
  );
}
