import { Body, Caption } from '@/shared/ui/components/Typography';
import { useTheme } from '@/shared/ui/theme';
import React, { useState } from 'react';
import { TextInput, View, type TextInputProps } from 'react-native';

type InputProps = TextInputProps & {
  label?: string;
  hint?: string;
  error?: string;
  rightAddon?: React.ReactNode;
};

export function Input({ label, hint, error, rightAddon, className, style, onFocus, onBlur, ...props }: InputProps) {
  const { colors, tokens, themeName } = useTheme();
  const isModern = themeName === 'modern';
  const [focused, setFocused] = useState(false);

  return (
    <View className="gap-1">
      {label ? <Body color="subtext">{label}</Body> : null}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          borderWidth: isModern ? 1 : 2,
          borderColor: error ? colors.danger : focused ? colors.primary : colors.border,
          borderRadius: tokens.radius.md,
          backgroundColor: colors.inputBg,
          overflow: 'hidden',
          position: 'relative',
        }}
      >
        <TextInput
          className={`min-h-11 flex-1 px-3 ${className ?? ''}`}
          style={[
            {
              color: colors.text,
              fontWeight: '500',
            },
            style,
          ]}
          placeholderTextColor={colors.subtext}
          onFocus={(event) => {
            setFocused(true);
            onFocus?.(event);
          }}
          onBlur={(event) => {
            setFocused(false);
            onBlur?.(event);
          }}
          {...props}
        />
        {rightAddon ? (
          <View style={{ paddingRight: 12, alignItems: 'center', justifyContent: 'center' }}>
            <Caption
              color="subtext"
              style={{
                fontWeight: '600',
                textAlignVertical: 'center',
                includeFontPadding: false,
              }}
            >
              {rightAddon}
            </Caption>
          </View>
        ) : null}
        <View
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            height: 3,
            backgroundColor: 'rgba(0,0,0,0.04)',
            pointerEvents: 'none',
          }}
        />
      </View>
      {error ? <Body color="danger">{error}</Body> : hint ? <Caption color="subtext">{hint}</Caption> : null}
    </View>
  );
}
