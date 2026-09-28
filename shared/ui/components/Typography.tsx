import { useTheme } from '@/shared/ui/theme';
import React from 'react';
import { Text, type TextProps, type TextStyle } from 'react-native';

type Variant = 'display' | 'titleXL' | 'titleL' | 'titleM' | 'body' | 'caption' | 'micro';

type TypographyProps = TextProps & {
  color?: 'text' | 'subtext' | 'primary' | 'danger' | 'success' | 'warning';
  align?: TextStyle['textAlign'];
};

function Typography({
  variant,
  color = 'text',
  align,
  style,
  className,
  children,
  ...rest
}: TypographyProps & { variant: Variant }) {
  // useTheme remainder: font tokens (sizes/line-heights/letter-spacing) and per-theme font families are structural, not colors.
  const { tokens, fonts } = useTheme();

  const displayFont = { fontFamily: fonts.display.fontFamily, fontWeight: fonts.display.fontWeight };
  const bodyFont = { fontFamily: fonts.body.fontFamily, fontWeight: fonts.body.fontWeight };
  const labelFont = { fontFamily: fonts.label.fontFamily, fontWeight: fonts.label.fontWeight, letterSpacing: fonts.label.letterSpacing ?? 0 };

  // Optical sizing: tracking and leading both come from tokens, so a heading
  // tightens as it grows (negative tracking, ~1.2 leading) while body copy
  // sits at a neutral tracking and a comfortable 1.44 leading. The previous
  // scale hardcoded tracking per variant and only tightened the two largest
  // steps, which left `titleM` loose and `micro` at 0.4 regardless of face.
  const variantStyles: Record<Variant, TextStyle> = {
    display: {
      fontSize: tokens.fontSizes.display,
      lineHeight: tokens.lineHeights.display,
      ...displayFont,
      letterSpacing: tokens.letterSpacing.display,
    },
    titleXL: {
      fontSize: tokens.fontSizes.titleXL,
      lineHeight: tokens.lineHeights.titleXL,
      ...displayFont,
      letterSpacing: tokens.letterSpacing.titleXL,
    },
    titleL: {
      fontSize: tokens.fontSizes.titleL,
      lineHeight: tokens.lineHeights.titleL,
      ...displayFont,
      letterSpacing: tokens.letterSpacing.titleL,
    },
    titleM: {
      fontSize: tokens.fontSizes.titleM,
      lineHeight: tokens.lineHeights.titleM,
      ...displayFont,
      letterSpacing: tokens.letterSpacing.titleM,
    },
    body: {
      fontSize: tokens.fontSizes.body,
      lineHeight: tokens.lineHeights.body,
      ...bodyFont,
      letterSpacing: tokens.letterSpacing.body,
    },
    caption: {
      fontSize: tokens.fontSizes.caption,
      lineHeight: tokens.lineHeights.caption,
      ...labelFont,
      letterSpacing: tokens.letterSpacing.caption,
    },
    micro: {
      fontSize: tokens.fontSizes.micro,
      lineHeight: tokens.lineHeights.micro,
      ...labelFont,
      textTransform: 'uppercase',
      letterSpacing: tokens.letterSpacing.micro,
    },
  };

  const colorClassMap: Record<NonNullable<TypographyProps['color']>, string> = {
    text: 'text-text',
    subtext: 'text-subtext',
    primary: 'text-primary',
    danger: 'text-danger',
    success: 'text-success',
    warning: 'text-warning',
  };

  return (
    <Text
      className={`${colorClassMap[color]} ${className ?? ''}`}
      style={[
        variantStyles[variant],
        {
          textAlign: align,
        },
        style,
      ]}
      {...rest}
    >
      {children}
    </Text>
  );
}

export function TitleDisplay(props: TypographyProps) {
  return <Typography variant="display" {...props} />;
}

export function TitleXL(props: TypographyProps) {
  return <Typography variant="titleXL" {...props} />;
}

export function TitleL(props: TypographyProps) {
  return <Typography variant="titleL" {...props} />;
}

export function TitleM(props: TypographyProps) {
  return <Typography variant="titleM" {...props} />;
}

export function Body(props: TypographyProps) {
  return <Typography variant="body" {...props} />;
}

export function Caption(props: TypographyProps) {
  return <Typography variant="caption" {...props} />;
}

export function Micro(props: TypographyProps) {
  return <Typography variant="micro" {...props} />;
}
