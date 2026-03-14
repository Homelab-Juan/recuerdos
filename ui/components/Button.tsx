import { Body } from '@/ui/components/Typography';
import { useTheme } from '@/ui/theme';
import React from 'react';
import { Pressable, type PressableProps, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

type ButtonProps = Omit<PressableProps, 'style'> & {
  label: string;
  variant?: ButtonVariant;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  fullWidth?: boolean;
};

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

export function Button({
  label,
  variant = 'primary',
  leftIcon,
  rightIcon,
  fullWidth = true,
  disabled,
  className,
  onPressIn,
  onPressOut,
  ...props
}: ButtonProps) {
  const { colors, tokens } = useTheme();
  const scale = useSharedValue(1);

  const variantStyles: Record<ButtonVariant, ViewStyle> = {
    primary: {
      backgroundColor: colors.primary,
      borderColor: colors.primary,
      borderWidth: 1,
    },
    secondary: {
      backgroundColor: colors.primarySoft,
      borderColor: colors.border,
      borderWidth: 1,
    },
    ghost: {
      backgroundColor: 'transparent',
      borderWidth: 0,
    },
    danger: {
      backgroundColor: colors.dangerSoft,
      borderColor: colors.dangerSoft,
      borderWidth: 1,
    },
  };

  const textColorByVariant: Record<ButtonVariant, 'text' | 'subtext' | 'danger' | 'primary'> = {
    primary: 'text',
    secondary: 'primary',
    ghost: 'primary',
    danger: 'danger',
  };

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  return (
    <AnimatedPressable
      disabled={disabled}
      className={`min-h-11 flex-row items-center justify-center gap-2 px-4 ${
        fullWidth ? 'w-full' : 'self-start'
      } ${className ?? ''}`}
      style={[
        {
          borderRadius: tokens.radius.md,
          opacity: disabled ? 0.6 : 1,
        },
        variantStyles[variant],
        animatedStyle,
      ]}
      onPressIn={(event) => {
        scale.value = withTiming(0.97, { duration: 90 });
        onPressIn?.(event);
      }}
      onPressOut={(event) => {
        scale.value = withTiming(1, { duration: 120 });
        onPressOut?.(event);
      }}
      {...props}
    >
      {leftIcon}
      <Body
        color={textColorByVariant[variant]}
        style={{
          fontWeight: tokens.textWeights.semibold,
          color: variant === 'primary' ? '#ffffff' : undefined,
        }}
      >
        {label}
      </Body>
      {rightIcon}
    </AnimatedPressable>
  );
}
