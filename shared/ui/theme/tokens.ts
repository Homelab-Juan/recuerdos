import type { TextStyle, ViewStyle } from 'react-native';

export const spacing = {
  4: 4,
  8: 8,
  12: 12,
  16: 16,
  24: 24,
  32: 32,
  40: 40,
  48: 48,
} as const;

export const radius = {
  sm: 10,
  md: 14,
  lg: 18,
  xl: 24,
} as const;

export const fontSizes = {
  titleXL: 32,
  titleL: 26,
  titleM: 20,
  body: 16,
  caption: 13,
  micro: 11,
} as const;

export const lineHeights: Record<keyof typeof fontSizes, number> = {
  titleXL: 38,
  titleL: 32,
  titleM: 26,
  body: 22,
  caption: 18,
  micro: 14,
};

export const textWeights: Record<
  'regular' | 'medium' | 'semibold' | 'bold',
  TextStyle['fontWeight']
> = {
  regular: '400',
  medium: '500',
  semibold: '600',
  bold: '700',
};

export const shadows: Record<'sm' | 'md' | 'lg', ViewStyle> = {
  sm: {
    shadowColor: '#0f172a',
    shadowOpacity: 0.06,
    shadowOffset: { width: 0, height: 2 },
    shadowRadius: 8,
    elevation: 1,
  },
  md: {
    shadowColor: '#0f172a',
    shadowOpacity: 0.08,
    shadowOffset: { width: 0, height: 5 },
    shadowRadius: 12,
    elevation: 2,
  },
  lg: {
    shadowColor: '#0f172a',
    shadowOpacity: 0.1,
    shadowOffset: { width: 0, height: 10 },
    shadowRadius: 18,
    elevation: 4,
  },
};

export const overlay = {
  /** Drawer/modal backdrop wash (was an inline Sidebar literal). */
  backdrop: 'rgba(0,0,0,0.36)',
  /** Hairline divider on card surfaces (was a SummaryBlock literal). */
  divider: 'rgba(0,0,0,0.06)',
  /** Pressed-row fill (was a TransactionsSheet literal). */
  pressed: '#f5f5f5',
  /** Input top inner shade (was an Input literal). */
  topShade: 'rgba(0,0,0,0.04)',
} as const;

export const tokens = {
  spacing,
  radius,
  fontSizes,
  lineHeights,
  textWeights,
  shadows,
  overlay,
} as const;

export type AppTokens = typeof tokens;
