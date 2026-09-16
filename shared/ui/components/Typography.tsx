import { useTheme } from '@/shared/ui/theme';
import React from 'react';
import { Text, type TextProps, type TextStyle } from 'react-native';

type Variant = 'titleXL' | 'titleL' | 'titleM' | 'body' | 'caption' | 'micro';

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
  // useTheme remainder: font tokens (sizes/line-heights) and per-theme font families are structural, not colors.
  const { tokens, fonts } = useTheme();

  const displayFont = { fontFamily: fonts.display.fontFamily, fontWeight: fonts.display.fontWeight };
  const bodyFont = { fontFamily: fonts.body.fontFamily, fontWeight: fonts.body.fontWeight };
  const labelFont = { fontFamily: fonts.label.fontFamily, fontWeight: fonts.label.fontWeight, letterSpacing: fonts.label.letterSpacing ?? 0 };

  const variantStyles: Record<Variant, TextStyle> = {
    titleXL: {
      fontSize: tokens.fontSizes.titleXL,
      lineHeight: tokens.lineHeights.titleXL,
      ...displayFont,
      letterSpacing: -0.4,
    },
    titleL: {
      fontSize: tokens.fontSizes.titleL,
      lineHeight: tokens.lineHeights.titleL,
      ...displayFont,
      letterSpacing: -0.2,
    },
    titleM: {
      fontSize: tokens.fontSizes.titleM,
      lineHeight: tokens.lineHeights.titleM,
      ...displayFont,
    },
    body: {
      fontSize: tokens.fontSizes.body,
      lineHeight: tokens.lineHeights.body,
      ...bodyFont,
    },
    caption: {
      fontSize: tokens.fontSizes.caption,
      lineHeight: tokens.lineHeights.caption,
      ...labelFont,
    },
    micro: {
      fontSize: tokens.fontSizes.micro,
      lineHeight: tokens.lineHeights.micro,
      ...labelFont,
      textTransform: 'uppercase',
      letterSpacing: 0.4,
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
