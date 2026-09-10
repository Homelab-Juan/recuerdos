import { Platform } from 'react-native';

export const V = {
  cream: '#EDE8DC',
  creamLight: '#F5F2EB',
  creamDark: '#D6CFBF',
  gold: '#C8BCA8',
  goldDark: '#716656',
  text: '#4A3F35',
  textMuted: '#6F665E',
};

const serifFont = Platform.select({
  ios: 'Georgia',
  android: 'serif',
  default: 'Georgia',
});

export const VFont = {
  heading: { fontFamily: serifFont, fontWeight: '700' as const },
  body: { fontFamily: serifFont, fontWeight: '400' as const },
  label: { fontFamily: serifFont, fontWeight: '600' as const, letterSpacing: 0.5 },
};

export const VDepth = {
  outerBorder: 2,
  midBorder: 1,
  innerBorder: 1,
  layerInset1: 2,
  layerInset2: 4,
  radiusSm: 8,
  radiusMd: 12,
  radiusLg: 14,
  shadowColor: '#000000',
} as const;

export const VAction = {
  editTint: '#E0F2F1',
  deleteTint: '#FCE4EC',
} as const;
