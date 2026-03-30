import { Body, Caption } from '@/ui/components/Typography';
import { useTheme } from '@/ui/theme';
import React from 'react';
import { TextInput, View, type TextInputProps } from 'react-native';

type InputProps = TextInputProps & {
  label?: string;
  hint?: string;
  error?: string;
};

export function Input({ label, hint, error, className, style, ...props }: InputProps) {
  const { colors, tokens, themeName } = useTheme();
  const isModern = themeName === 'modern';

  return (
    <View className="gap-2">
      {label ? <Caption color="subtext">{label}</Caption> : null}
      <TextInput
        className={`min-h-11 px-3 ${className ?? ''}`}
        style={[
          {
            borderWidth: isModern ? 1 : 2,
            borderColor: error ? colors.danger : isModern ? colors.primary : colors.border,
            borderRadius: tokens.radius.md,
            backgroundColor: colors.card,
            color: colors.text,
          },
          style,
        ]}
        placeholderTextColor={colors.subtext}
        {...props}
      />
      {error ? <Body color="danger">{error}</Body> : hint ? <Caption color="subtext">{hint}</Caption> : null}
    </View>
  );
}
