import { Caption } from '@/shared/ui/components/Typography';
import { useTheme } from '@/shared/ui/theme';
import React from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';

type BadgeProps = {
  label?: string;
  tone?: 'primary' | 'success' | 'danger' | 'neutral' | 'accent';
  /** Leading status dot rendered in the given color (e.g. split pills). */
  dotColor?: string;
  /** Leading icon rendered before the label. */
  icon?: React.ReactNode;
  /**
   * Render only the adornment with no pill container (e.g. icon-only
   * badges such as the shared-users glyph). Keeps one badge API for
   * pill and icon-only usages.
   */
  plain?: boolean;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
};

export function Badge({ label, tone = 'neutral', dotColor, icon, plain = false, accessibilityLabel, style }: BadgeProps) {
  // useTheme remainder: radius/font tokens + the isModern border-width branch
  // are structural, not colors; dotColor is an arbitrary caller string prop, not a var.
  const { tokens, fonts, themeName } = useTheme();
  const isModern = themeName !== 'cupcake';

  if (plain) {
    return (
      <View
        style={[{ alignSelf: 'center' }, style]}
        accessibilityRole="image"
        accessibilityLabel={accessibilityLabel}
      >
        {icon}
      </View>
    );
  }

  const backgroundClass = {
    primary: 'bg-primary-soft',
    success: 'bg-success-soft',
    danger: 'bg-danger-soft',
    neutral: 'bg-card',
    accent: 'bg-accent-soft',
  };

  const borderClass = {
    primary: 'border-border',
    success: 'border-border',
    danger: 'border-border',
    neutral: 'border-border',
    accent: 'border-accent',
  };

  const textClass = {
    primary: 'text-text',
    success: 'text-text',
    danger: 'text-text',
    neutral: 'text-subtext',
    accent: 'text-text',
  };

  const hasAdornment = dotColor !== undefined || icon !== undefined;

  return (
    <View
      className={`self-start px-2.5 py-1 ${backgroundClass[tone]} ${borderClass[tone]}`}
      style={[
        {
          borderRadius: tokens.radius.xl,
          borderWidth: isModern ? 1 : 2,
          flexDirection: hasAdornment ? 'row' : undefined,
          alignItems: hasAdornment ? 'center' : undefined,
          gap: hasAdornment ? 4 : undefined,
        },
        style,
      ]}
      accessibilityLabel={accessibilityLabel ?? label}
    >
      {dotColor !== undefined ? (
        <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: dotColor }} />
      ) : null}
      {icon}
      {label !== undefined ? (
        <Caption className={textClass[tone]} style={{ fontFamily: fonts.label.fontFamily, fontWeight: fonts.label.fontWeight }}>{label}</Caption>
      ) : null}
    </View>
  );
}
