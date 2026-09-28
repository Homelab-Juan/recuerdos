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
  const borderToneClass = error ? 'border-danger' : focused ? 'border-primary' : 'border-outline';

  return (
    <View className="gap-1">
      {label ? <Body color="subtext">{label}</Body> : null}
      <View
        className={isAmount ? borderToneClass : `bg-input-bg ${borderToneClass}`}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: isAmount ? 'center' : undefined,
          // The resting field now uses `outline` (a mid grey that clears 3:1
          // against the field fill) rather than the hairline `border`, so the
          // control boundary is actually perceivable; focus raises it to the
          // accent. Both ratios are asserted in `themes.contrast.test.ts`.
          borderWidth: isAmount ? 0 : isModern ? tokens.borderWidths.hairline : tokens.borderWidths.thick,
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
              fontWeight: tokens.textWeights.medium,
            },
            isAmount
              ? {
                  minHeight: tokens.spacing[56],
                  paddingHorizontal: 0,
                  paddingVertical: tokens.spacing[8],
                  fontSize: tokens.fontSizes.amount,
                  fontWeight: tokens.textWeights.bold,
                  letterSpacing: tokens.letterSpacing.amount,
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
          <View style={{ paddingRight: tokens.spacing[12], alignItems: 'center', justifyContent: 'center' }}>
            <Caption
              color="subtext"
              style={{
                fontWeight: tokens.textWeights.semibold,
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
        {/* Visible focus indicator. A border-colour change alone is a weak
            signal (it shifts hue rather than adding a distinct edge), so focus
            also paints an inset accent rule; it sits inside the field's
            `overflow: hidden`, so it needs no offset and cannot overlap a label
            or be clipped. The amount variant is borderless by design and is
            left without the ring. */}
        {!isAmount && focused ? (
          <View
            style={{
              pointerEvents: 'none',
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              height: tokens.ring.width,
              backgroundColor: colors.primary,
            }}
          />
        ) : null}
      </View>
      {error ? <Body color="danger">{error}</Body> : hint ? <Caption color="subtext">{hint}</Caption> : null}
    </View>
  );
}
