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
  // useTheme remainder: tint override (arbitrary caller string), label
  // on-primary-container tone (Body color prop has no such tone), editOrange
  // alpha ring derives a string color, and radius/borderWidth tokens plus the
  // isModern structural branches are not colors.
  const { tokens, colors, fonts, themeName } = useTheme();
  const isModern = themeName !== 'cupcake';
  const scale = useSharedValue(1);

  const editOrange = colors.actionEdit;
  const variantClass: Record<ButtonVariant, string> = {
    primary: isModern ? 'bg-primary-container border-primary-container' : 'bg-card-alt border-primary',
    standard: isModern ? 'bg-primary-container border-primary-container' : 'bg-primary-soft border-primary',
    secondary: isModern ? 'bg-card border-action-edit' : 'bg-card-alt border-primary',
    ghost: isModern ? 'bg-accent-soft border-action-edit' : 'bg-primary-soft border-accent',
    danger: isModern ? 'bg-action-delete border-action-edit' : 'bg-action-delete border-primary',
    edit: isModern ? 'bg-action-edit border-action-edit' : 'bg-action-edit border-primary',
  };
  const variantStructure: Record<ButtonVariant, ViewStyle> = {
    primary: {
      borderWidth: isModern ? 0 : 2,
    },
    standard: {
      borderWidth: isModern ? 0 : 2,
    },
    secondary: {
      borderWidth: isModern ? 1 : 2,
    },
    ghost: {
      borderWidth: isModern ? 0 : 2,
    },
    danger: {
      borderWidth: isModern ? 1 : 2,
    },
    edit: {
      borderWidth: isModern ? 1 : 2,
    },
  };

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
        {
          borderRadius: isModern && variant === 'primary' ? tokens.radius.xl : tokens.radius.md,
          opacity: disabled ? 0.6 : 1,
        },
        variantStructure[variant],
        tintStyle,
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
            className="border-border"
            style={{
              position: 'absolute',
              top: 2,
              right: 2,
              bottom: 2,
              left: 2,
              borderWidth: 1,
              borderRadius: tokens.radius.md - 2,
            }}
          />
          <View
            pointerEvents="none"
            className="border-outline-variant"
            style={{
              position: 'absolute',
              top: 4,
              right: 4,
              bottom: 4,
              left: 4,
              borderWidth: 1,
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
