import { Body } from '@/ui/components/Typography';
import { useTheme } from '@/ui/theme';
import { V, VFont } from '@/ui/theme/victorianTokens';
import React from 'react';
import { Pressable, View, type PressableProps, type ViewStyle } from 'react-native';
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
  const { tokens } = useTheme();
  const scale = useSharedValue(1);

  const variantStyles: Record<ButtonVariant, ViewStyle> = {
    primary: {
      backgroundColor: V.creamLight,
      borderColor: V.goldDark,
      borderWidth: 2,
    },
    secondary: {
      backgroundColor: V.cream,
      borderColor: V.goldDark,
      borderWidth: 2,
    },
    ghost: {
      backgroundColor: V.creamLight,
      borderColor: V.gold,
      borderWidth: 2,
    },
    danger: {
      backgroundColor: V.cream,
      borderColor: V.goldDark,
      borderWidth: 2,
    },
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
      <View pointerEvents="none" style={{ position: 'absolute', top: 2, right: 2, bottom: 2, left: 2, borderWidth: 1, borderColor: V.gold, borderRadius: tokens.radius.md - 2 }} />
      <View pointerEvents="none" style={{ position: 'absolute', top: 4, right: 4, bottom: 4, left: 4, borderWidth: 1, borderColor: V.creamDark, borderRadius: tokens.radius.md - 4 }} />
      {leftIcon}
      <Body
        color="text"
        style={{
          ...VFont.label,
          color: V.text,
        }}
      >
        {label}
      </Body>
      {rightIcon}
    </AnimatedPressable>
  );
}
