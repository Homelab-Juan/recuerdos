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
  // useTheme remainder: dotColor is an arbitrary caller string prop, not a var;
  // the radius/height/opacity tokens below are structural.
  const { tokens, colors, fonts, themeName } = useTheme();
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

  // The badge fill is a tint, so the border only needs to separate the pill from
  // a same-family card behind it — a hairline in the modern skins, and the
  // heavier Victorian rule elsewhere.
  const borderClass = {
    primary: isModern ? 'border-transparent' : 'border-border',
    success: isModern ? 'border-transparent' : 'border-border',
    danger: isModern ? 'border-transparent' : 'border-border',
    neutral: isModern ? 'border-border' : 'border-border',
    accent: isModern ? 'border-transparent' : 'border-accent',
  };

  // Ink is chosen per tone instead of always being `text`, so a success badge
  // actually reads as success. `ink` names the `colors` key and `inkClass` its
  // var-bridge class in one place — keeping the two in a single record avoids
  // the two-maps-drift hazard. Every pairing is asserted at WCAG AA in
  // `themes.contrast.test.ts` (ink-on-tint for all five tones, all themes).
  const toneInk = {
    primary: { ink: 'onPrimaryContainer', inkClass: 'text-on-primary-container' },
    success: { ink: 'success', inkClass: 'text-success' },
    danger: { ink: 'danger', inkClass: 'text-danger' },
    neutral: { ink: 'subtext', inkClass: 'text-subtext' },
    accent: { ink: 'onSecondaryContainer', inkClass: 'text-on-secondary-container' },
  } as const;

  const hasAdornment = dotColor !== undefined || icon !== undefined;

  return (
    <View
      className={`self-start px-2.5 py-1 ${backgroundClass[tone]} ${borderClass[tone]}`}
      style={[
        {
          borderRadius: tokens.radius.full,
          borderWidth: isModern ? tokens.borderWidths.hairline : tokens.borderWidths.thick,
          flexDirection: hasAdornment ? 'row' : undefined,
          alignItems: hasAdornment ? 'center' : undefined,
          gap: hasAdornment ? tokens.spacing[4] : undefined,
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
        <Caption
          className={toneInk[tone].inkClass}
          style={{
            fontFamily: fonts.label.fontFamily,
            fontWeight: fonts.label.fontWeight,
            color: colors[toneInk[tone].ink],
          }}
        >
          {label}
        </Caption>
      ) : null}
    </View>
  );
}
