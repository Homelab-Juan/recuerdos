import { Caption } from '@/ui/components/Typography';
import { useTheme } from '@/ui/theme';
import React from 'react';
import { View } from 'react-native';

type BadgeProps = {
  label: string;
  tone?: 'primary' | 'success' | 'danger' | 'neutral';
};

export function Badge({ label, tone = 'neutral' }: BadgeProps) {
  const { colors, tokens } = useTheme();

  const background = {
    primary: colors.primarySoft,
    success: colors.successSoft,
    danger: colors.dangerSoft,
    neutral: colors.background,
  };

  const textColor = {
    primary: colors.primary,
    success: colors.success,
    danger: colors.danger,
    neutral: colors.subtext,
  };

  return (
    <View
      className="self-start px-2.5 py-1"
      style={{
        backgroundColor: background[tone],
        borderRadius: tokens.radius.xl,
      }}
    >
      <Caption style={{ color: textColor[tone], fontWeight: tokens.textWeights.semibold }}>{label}</Caption>
    </View>
  );
}
