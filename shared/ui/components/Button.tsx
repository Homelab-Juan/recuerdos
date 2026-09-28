import { Body } from '@/shared/ui/components/Typography';
import { useTheme } from '@/shared/ui/theme';
import React, { useState } from 'react';
import { Pressable, View, type PressableProps, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

type ButtonVariant = 'primary' | 'standard' | 'secondary' | 'ghost' | 'danger' | 'edit';

type ButtonProps = PressableProps & {
  label: string;
  variant?: ButtonVariant;
  tint?: string;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  fullWidth?: boolean;
};

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

export function Button({
  label,
  variant = 'edit',
  tint,
  leftIcon,
  rightIcon,
  fullWidth = true,
  disabled,
  className,
  onFocus,
  onBlur,
  onPressIn,
  onPressOut,
  style,
  ...props
}: ButtonProps) {
  // useTheme remainder: tint override (arbitrary caller string) and the
  // isModern structural branch are not colors; every other color below comes
  // from the theme through the var bridge.
  const { tokens, colors, fonts, themeName } = useTheme();
  const isModern = themeName !== 'cupcake';
  const scale = useSharedValue(1);
  const [focused, setFocused] = useState(false);

  // Modern hierarchy, strongest to weakest: a solid accent `primary` (one per
  // screen), a soft accent `standard`/`edit` (the ubiquitous default), a
  // neutral `secondary`, and a bare `ghost`. `danger` is a soft tint with
  // danger ink. `primary` and `standard` previously resolved to the *same*
  // fill, so a screen's main call to action was indistinguishable from its
  // secondary action; that is the main reason the app read flat.
  const variantClass: Record<ButtonVariant, string> = {
    primary: isModern ? 'bg-primary' : 'bg-card-alt border-primary',
    standard: isModern ? 'bg-primary-container' : 'bg-primary-soft border-primary',
    secondary: isModern ? 'bg-card border-border' : 'bg-card-alt border-primary',
    ghost: isModern ? 'bg-transparent' : 'bg-primary-soft border-accent',
    danger: isModern ? 'bg-action-delete' : 'bg-action-delete border-primary',
    edit: isModern ? 'bg-primary-soft' : 'bg-action-edit border-primary',
  };
  // `borderWidth: 0` rather than omitting the class: the Tailwind border
  // utilities are opt-in, but a caller-supplied `className` can re-add one.
  const variantStructure: Record<ButtonVariant, ViewStyle> = {
    primary: { borderWidth: isModern ? 0 : 2 },
    standard: { borderWidth: isModern ? 0 : 2 },
    secondary: { borderWidth: isModern ? tokens.borderWidths.hairline : 2 },
    ghost: { borderWidth: 0 },
    danger: { borderWidth: isModern ? 0 : 2 },
    edit: { borderWidth: isModern ? 0 : 2 },
  };

  const labelColor = isModern
    ? variant === 'primary'
      ? colors.onPrimary
      : variant === 'standard' || variant === 'edit'
        ? colors.onPrimaryContainer
        : variant === 'danger'
          ? colors.danger
          : colors.text
    : colors.text;

  // Only the filled tiers get elevation; a flat tint with a shadow reads muddy.
  const elevation = !isModern
    ? tokens.shadows.sm
    : variant === 'primary'
      ? tokens.shadows.xs
      : variant === 'secondary'
        ? tokens.shadows.xs
        : tokens.shadows.none;

  const tintStyle: ViewStyle | undefined = tint ? { backgroundColor: tint } : undefined;

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  const labelFont = {
    fontFamily: fonts.label.fontFamily,
    fontWeight: fonts.label.fontWeight,
    letterSpacing: fonts.label.letterSpacing ?? 0,
  };

  return (
    <AnimatedPressable
      disabled={disabled}
      className={`min-h-11 flex-row items-center justify-center gap-2 px-4 ${
        fullWidth ? 'w-full' : 'self-start'
      } ${variantClass[variant]} ${className ?? ''}`}
      style={[
        elevation,
        {
          borderRadius: tokens.radius.md,
          opacity: disabled ? tokens.opacity.disabled : 1,
        },
        variantStructure[variant],
        tintStyle,
        animatedStyle,
        style,
      ]}
      onPressIn={(event) => {
        scale.value = withTiming(tokens.motion.pressScale, { duration: tokens.motion.durationInstant });
        onPressIn?.(event);
      }}
      onPressOut={(event) => {
        scale.value = withTiming(1, { duration: tokens.motion.duration });
        onPressOut?.(event);
      }}
      onFocus={(event) => {
        setFocused(true);
        onFocus?.(event);
      }}
      onBlur={(event) => {
        setFocused(false);
        onBlur?.(event);
      }}
      accessibilityRole="button"
      {...props}
    >
      {!isModern && (
        <>
          <View
            className="border-border"
            style={{
              pointerEvents: 'none',
              position: 'absolute',
              top: 2,
              right: 2,
              bottom: 2,
              left: 2,
              borderWidth: tokens.borderWidths.hairline,
              borderRadius: tokens.radius.sm,
            }}
          />
        </>
      )}
      {leftIcon}
      <Body
        color="text"
        style={{
          ...labelFont,
          color: labelColor,
        }}
      >
        {label}
      </Body>
      {rightIcon}
      {/* Keyboard focus indicator. Drawn as a sibling so it never intercepts the
          press, and coloured from the theme accent so it holds ≥3:1 against
          every surface in every theme (asserted for `primary` in
          `themes.contrast.test.ts`). */}
      {focused ? (
        <View
          style={{
            pointerEvents: 'none',
            position: 'absolute',
            top: -tokens.ring.offset,
            right: -tokens.ring.offset,
            bottom: -tokens.ring.offset,
            left: -tokens.ring.offset,
            borderWidth: tokens.ring.width,
            borderColor: colors.primary,
            borderRadius: tokens.radius.md + tokens.ring.offset,
          }}
        />
      ) : null}
    </AnimatedPressable>
  );
}
