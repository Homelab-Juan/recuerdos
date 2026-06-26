import { useTheme } from '@/shared/ui/theme';
import React from 'react';
import { Text, type TextProps, type TextStyle } from 'react-native';

type Variant = 'titleXL' | 'titleL' | 'titleM' | 'body' | 'caption' | 'micro';

type TypographyProps = TextProps & {
  color?: 'text' | 'subtext' | 'primary' | 'danger' | 'success';
  align?: TextStyle['textAlign'];
};

function Typography({
  variant,
  color = 'text',
  align,
  style,
  children,
  ...rest
}: TypographyProps & { variant: Variant }) {
  const { colors, tokens, fonts } = useTheme();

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

  const colorMap = {
    text: colors.text,
    subtext: colors.subtext,
    primary: colors.primary,
    danger: colors.danger,
    success: colors.success,
  };

  return (
    <Text
      style={[
        variantStyles[variant],
        {
          color: colorMap[color],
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
