import { useTheme } from '@/ui/theme';
import React from 'react';
import { Pressable, type PressableProps } from 'react-native';

type IconButtonProps = PressableProps & {
  icon: React.ReactNode;
  tone?: 'neutral' | 'primary' | 'danger';
};

export function IconButton({ icon, tone = 'neutral', disabled, className, ...props }: IconButtonProps) {
  const { colors, tokens } = useTheme();

  const toneBg = {
    neutral: colors.card,
    primary: colors.primarySoft,
    danger: colors.dangerSoft,
  };

  const toneBorder = {
    neutral: colors.border,
    primary: colors.primarySoft,
    danger: colors.dangerSoft,
  };

  return (
    <Pressable
      className={`min-h-11 min-w-11 items-center justify-center px-3 ${className ?? ''}`}
      disabled={disabled}
      style={{
        borderRadius: tokens.radius.md,
        borderWidth: 1,
        backgroundColor: toneBg[tone],
        borderColor: toneBorder[tone],
        opacity: disabled ? 0.6 : 1,
      }}
      {...props}
    >
      {icon}
    </Pressable>
  );
}
