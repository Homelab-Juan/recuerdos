import { Body, Caption } from '@/shared/ui/components/Typography';
import { useTheme } from '@/shared/ui/theme';
import React, { useState } from 'react';
import { TextInput, View, type TextInputProps } from 'react-native';

type InputProps = TextInputProps & {
  label?: string;
  hint?: string;
  error?: string;
  rightAddon?: React.ReactNode;
  /**
   * Visual size. `'default'` renders the standard bordered field with
   * label/hint/error chrome. `'amount'` renders the borderless centred
   * 48px amount entry (previously hand-rolled in FinanceAmountField).
   */
  size?: 'default' | 'amount';
};

export function Input({ label, hint, error, rightAddon, size = 'default', className, style, onFocus, onBlur, ...props }: InputProps) {
  const { colors, tokens, themeName } = useTheme();
  const isModern = themeName !== 'cupcake';
  const [focused, setFocused] = useState(false);
  const isAmount = size === 'amount';
  // Dynamic border tone (error/focused/default) expressed via conditional
  // className against the var bridge; structural width/radius stay in style.
  const borderToneClass = error ? 'border-danger' : focused ? 'border-primary' : 'border-border';

  return (
    <View className="gap-1">
      {label ? <Body color="subtext">{label}</Body> : null}
      <View
        className={isAmount ? borderToneClass : `bg-input-bg ${borderToneClass}`}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: isAmount ? 'center' : undefined,
          borderWidth: isAmount ? 0 : isModern ? 1 : 2,
          borderRadius: isAmount ? 0 : tokens.radius.md,
          overflow: 'hidden',
          position: 'relative',
        }}
      >
        {/* Remainder: TextInput `color` style + `placeholderTextColor` are
            string props, genuinely non-expressible as className — keep useTheme. */}
        <TextInput
          {...(label ? { accessibilityLabel: label } : {})}
          className={isAmount ? `flex-1 ${className ?? ''}` : `min-h-11 flex-1 px-3 ${className ?? ''}`}
          style={[
            {
              color: colors.text,
              fontWeight: '500',
            },
            isAmount
              ? {
                  minHeight: 56,
                  paddingHorizontal: 0,
                  paddingVertical: 8,
                  fontSize: 48,
                  fontWeight: '700',
                  letterSpacing: -1,
                  textAlign: 'center',
                }
              : null,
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
        {isAmount ? null : (
          <View
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              height: 3,
              backgroundColor: tokens.overlay.topShade,
              pointerEvents: 'none',
            }}
          />
        )}
      </View>
      {error ? <Body color="danger">{error}</Body> : hint ? <Caption color="subtext">{hint}</Caption> : null}
    </View>
  );
}
