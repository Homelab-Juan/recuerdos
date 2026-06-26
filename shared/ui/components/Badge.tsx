import { Caption } from '@/shared/ui/components/Typography';
import { useTheme } from '@/shared/ui/theme';
import React from 'react';
import { View } from 'react-native';

type BadgeProps = {
  label: string;
  tone?: 'primary' | 'success' | 'danger' | 'neutral';
};

export function Badge({ label, tone = 'neutral' }: BadgeProps) {
  const { tokens, colors, fonts, themeName } = useTheme();
  const isModern = themeName === 'modern';

  const background = {
    primary: colors.primarySoft,
    success: colors.successSoft,
    danger: colors.dangerSoft,
    neutral: colors.card,
  };

  const textColor = {
    primary: colors.text,
    success: colors.text,
    danger: colors.text,
    neutral: colors.subtext,
  };

  return (
    <View
      className="self-start px-2.5 py-1"
      style={{
        backgroundColor: background[tone],
        borderRadius: tokens.radius.xl,
        borderWidth: isModern ? 1 : 2,
        borderColor: colors.border,
      }}
    >
      <Caption style={{ color: textColor[tone], fontFamily: fonts.label.fontFamily, fontWeight: fonts.label.fontWeight }}>{label}</Caption>
    </View>
  );
}
