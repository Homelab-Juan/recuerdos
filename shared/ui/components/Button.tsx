import { Body } from '@/shared/ui/components/Typography';
import { useTheme } from '@/shared/ui/theme';
import React from 'react';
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
  onPressIn,
  onPressOut,
  style,
  ...props
}: ButtonProps) {
  const { tokens, colors, fonts, themeName } = useTheme();
  const isModern = themeName === 'modern';
  const scale = useSharedValue(1);

  const editOrange = colors.actionEdit;
  const variantStyles: Record<ButtonVariant, ViewStyle> = {
    primary: {
      backgroundColor: isModern ? (colors.primaryContainer ?? colors.primarySoft) : (colors.cardAlt ?? colors.primarySoft),
      borderColor: isModern ? editOrange : colors.primary,
      borderWidth: isModern ? 0 : 2,
    },
    standard: {
      backgroundColor: isModern ? (colors.primaryContainer ?? colors.primarySoft) : colors.primarySoft,
      borderColor: isModern ? editOrange : colors.primary,
      borderWidth: isModern ? 0 : 2,
    },
    secondary: {
      backgroundColor: isModern ? colors.card : (colors.cardAlt ?? colors.card),
      borderColor: isModern ? editOrange : colors.primary,
      borderWidth: isModern ? 1 : 2,
    },
    ghost: {
      backgroundColor: isModern ? (colors.accentSoft ?? colors.primarySoft) : colors.primarySoft,
      borderColor: isModern ? editOrange : colors.accent,
      borderWidth: isModern ? 0 : 2,
    },
    danger: {
      backgroundColor: colors.actionDelete,
      borderColor: isModern ? editOrange : colors.primary,
      borderWidth: isModern ? 1 : 2,
    },
    edit: {
      backgroundColor: colors.actionEdit,
      borderColor: isModern ? editOrange : colors.primary,
      borderWidth: isModern ? 1 : 2,
    },
  };

  const resolvedVariantStyle: ViewStyle = tint
    ? { ...variantStyles[variant], backgroundColor: tint }
    : variantStyles[variant];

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
      } ${className ?? ''}`}
      style={[
        {
          borderRadius: isModern && variant === 'primary' ? tokens.radius.xl : tokens.radius.md,
          opacity: disabled ? 0.6 : 1,
        },
        resolvedVariantStyle,
        animatedStyle,
        style,
      ]}
      onPressIn={(event) => {
        scale.value = withTiming(0.97, { duration: 90 });
        onPressIn?.(event);
      }}
      onPressOut={(event) => {
        scale.value = withTiming(1, { duration: 120 });
        onPressOut?.(event);
      }}
      accessibilityRole="button"
      {...props}
    >
      {!isModern && (
        <>
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              top: 2,
              right: 2,
              bottom: 2,
              left: 2,
              borderWidth: 1,
              borderColor: colors.border,
              borderRadius: tokens.radius.md - 2,
            }}
          />
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              top: 4,
              right: 4,
              bottom: 4,
              left: 4,
              borderWidth: 1,
              borderColor: colors.outlineVariant ?? colors.border,
              borderRadius: tokens.radius.md - 4,
            }}
          />
        </>
      )}
      {isModern && variant === 'primary' && (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
            borderWidth: 2,
            borderColor: editOrange + '1A',
            borderRadius: tokens.radius.xl,
          }}
        />
      )}
      {leftIcon}
      <Body
        color="text"
        style={{
          ...labelFont,
          color:
            isModern && (variant === 'primary' || variant === 'standard')
              ? (colors.onPrimaryContainer ?? colors.text)
              : colors.text,
        }}
      >
        {label}
      </Body>
      {rightIcon}
    </AnimatedPressable>
  );
}
