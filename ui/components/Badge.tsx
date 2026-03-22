import { Caption } from '@/ui/components/Typography';
import { useTheme } from '@/ui/theme';
import { V } from '@/ui/theme/victorianTokens';
import React from 'react';
import { View } from 'react-native';

type BadgeProps = {
  label: string;
  tone?: 'primary' | 'success' | 'danger' | 'neutral';
};

export function Badge({ label, tone = 'neutral' }: BadgeProps) {
  const { tokens } = useTheme();

  const background = {
    primary: V.cream,
    success: V.cream,
    danger: V.cream,
    neutral: V.creamLight,
  };

  const textColor = {
    primary: V.text,
    success: V.text,
    danger: V.text,
    neutral: V.textMuted,
  };

  return (
    <View
      className="self-start px-2.5 py-1"
      style={{
        backgroundColor: background[tone],
        borderRadius: tokens.radius.xl,
        borderWidth: 1.5,
        borderColor: V.goldDark,
      }}
    >
      <Caption style={{ color: textColor[tone], fontFamily: 'Georgia', fontWeight: '600' }}>{label}</Caption>
    </View>
  );
}
