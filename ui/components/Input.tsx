import { Body, Caption } from '@/ui/components/Typography';
import { useTheme } from '@/ui/theme';
import { V } from '@/ui/theme/victorianTokens';
import React from 'react';
import { TextInput, View, type TextInputProps } from 'react-native';

type InputProps = TextInputProps & {
  label?: string;
  hint?: string;
  error?: string;
};

export function Input({ label, hint, error, className, style, ...props }: InputProps) {
  const { colors, tokens } = useTheme();

  return (
    <View className="gap-2">
      {label ? <Caption color="subtext">{label}</Caption> : null}
      <TextInput
        className={`min-h-11 px-3 ${className ?? ''}`}
        style={[
          {
            borderWidth: 2,
            borderColor: error ? V.goldDark : V.gold,
            borderRadius: tokens.radius.md,
            backgroundColor: V.cream,
            color: V.text,
          },
          style,
        ]}
        placeholderTextColor={V.textMuted}
        {...props}
      />
      {error ? <Body color="danger">{error}</Body> : hint ? <Caption color="subtext">{hint}</Caption> : null}
    </View>
  );
}
