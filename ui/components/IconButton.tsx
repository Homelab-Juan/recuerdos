import { useTheme } from '@/ui/theme';
import { V } from '@/ui/theme/victorianTokens';
import React from 'react';
import { Pressable, type PressableProps, View } from 'react-native';

type IconButtonProps = PressableProps & {
  icon: React.ReactNode;
  tone?: 'neutral' | 'primary' | 'danger';
};

export function IconButton({ icon, tone = 'neutral', disabled, className, ...props }: IconButtonProps) {
  const { tokens } = useTheme();
  const resolvedIconColor = tone === 'primary' || tone === 'danger' ? V.text : undefined;
  const resolvedIcon = React.isValidElement(icon) && resolvedIconColor
    ? React.cloneElement(icon as React.ReactElement<{ color?: string }>, { color: resolvedIconColor })
    : icon;

  const toneBg = {
    neutral: V.creamLight,
    primary: V.creamLight,
    danger: V.cream,
  };

  const toneBorder = {
    neutral: V.goldDark,
    primary: V.goldDark,
    danger: V.goldDark,
  };

  return (
    <Pressable
      className={`min-h-11 min-w-11 items-center justify-center px-3 ${className ?? ''}`}
      disabled={disabled}
      style={{
        borderRadius: tokens.radius.md,
        borderWidth: 2,
        backgroundColor: toneBg[tone],
        borderColor: toneBorder[tone],
        position: 'relative',
        overflow: 'hidden',
        opacity: disabled ? 0.6 : 1,
      }}
      {...props}
    >
      <View pointerEvents="none" style={{ position: 'absolute', top: 2, right: 2, bottom: 2, left: 2, borderWidth: 1, borderColor: V.gold, borderRadius: tokens.radius.md - 2 }} />
      <View pointerEvents="none" style={{ position: 'absolute', top: 4, right: 4, bottom: 4, left: 4, borderWidth: 1, borderColor: V.creamDark, borderRadius: tokens.radius.md - 4 }} />
      {resolvedIcon}
    </Pressable>
  );
}
