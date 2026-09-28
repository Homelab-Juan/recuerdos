import { Platform } from 'react-native';

/**
 * `cupcake` — the historical "Victorian" skin.
 *
 * Retuned rather than left as-is: the parchment identity and the serif stack
 * are kept (users chose it), but the ramp is cleaner and the ink is darker
 * (`#4A3F35` → `#3F372E`), which lifts body-text contrast. This theme is
 * reference-only — it is not in the active theme list and is not axe-gated
 * (see `themes.ts` and the Q4 note there), so it must simply resolve and read
 * well, not lead the visual direction.
 */
export const V = {
  cream: '#EFE9DD',
  creamLight: '#F7F3EA',
  creamDark: '#E7DFD0',
  gold: '#856527',
  goldDark: '#6B5B45',
  text: '#3F372E',
  textMuted: '#615749',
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
  radiusLg: 16,
  shadowColor: '#2A2118',
} as const;

export const VAction = {
  editTint: '#E8D9B8',
  deleteTint: '#EFD6CE',
} as const;
