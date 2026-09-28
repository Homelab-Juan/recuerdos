import type { TextStyle, ViewStyle } from 'react-native';

/**
 * Theme-independent design tokens.
 *
 * Every key here is consumed directly by ~50 components, so this file is
 * **additive only**: existing keys are never removed or renamed. New keys are
 * added where the modern visual language needs a name that did not exist
 * (elevation ramp steps, focus ring, motion, hairline widths, optical
 * letter-spacing, control heights, disabled/pressed opacities).
 *
 * The scale is a 4px rhythm with a 2px half-step, tightened from the previous
 * looser ramp: radii are smaller (the old scale topped out at 24px, which made
 * every surface read inflated) and the shadow ramp gained `xs`/`xl` so
 * elevation can be tuned instead of defaulting to one of three blurs.
 */

export const spacing = {
  0: 0,
  2: 2,
  4: 4,
  6: 6,
  8: 8,
  10: 10,
  12: 12,
  16: 16,
  20: 20,
  24: 24,
  32: 32,
  40: 40,
  48: 48,
  56: 56,
  64: 64,
  96: 96,
} as const;

export const radius = {
  none: 0,
  /** 2px — checkbox/swatch corners. */
  xs: 6,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  /** Pills, avatars and circular controls. */
  full: 999,
} as const;

export const fontSizes = {
  /** Marketing/hero display. New: the old scale jumped 26 → 32 with no top step. */
  display: 40,
  titleXL: 30,
  titleL: 24,
  titleM: 18,
  body: 16,
  caption: 13,
  micro: 11,
  /** Bespoke large-figure entry (`Input size="amount"`). */
  amount: 48,
} as const;

export const lineHeights: Record<keyof typeof fontSizes, number> = {
  // Tracking tightens as size grows and the measure shortens, so large text
  // keeps a ~1.15–1.2 ratio while body copy sits at a comfortable 1.44.
  display: 46,
  titleXL: 36,
  titleL: 30,
  titleM: 24,
  body: 23,
  caption: 18,
  micro: 14,
  amount: 54,
};

/**
 * Optical letter-spacing: negative tracking on large sizes (tightens the
 * apparent colour of a heading), neutral at body size, positive on the
 * uppercase micro style so its glyphs do not fuse. Read by `Typography`
 * instead of hardcoding per-variant values in the component.
 */
export const letterSpacing: Record<keyof typeof fontSizes, number> = {
  display: -1,
  titleXL: -0.6,
  titleL: -0.4,
  titleM: -0.2,
  body: 0,
  caption: 0,
  micro: 0.5,
  amount: -1,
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

/**
 * Hairline / emphasized border widths. New: components previously hardcoded
 * `1` and `2` inline, which is why the cupcake skin ended up with 2px
 * double-rule ornament on every surface.
 */
export const borderWidths = {
  hairline: 1,
  thick: 2,
  /** Focus-ring stroke width (see `ring`). */
  focus: 2,
} as const;

/** Interactive control heights. `md` is the 44px WCAG target-size floor. */
export const controlHeight = {
  sm: 36,
  md: 44,
  lg: 52,
} as const;

/** State opacities for pressed/disabled affordances. */
export const opacity = {
  disabled: 0.55,
  pressed: 0.92,
  /** Decorative overlays drawn on top of a fill (inner rules, dividers). */
  subtle: 0.5,
} as const;

/**
 * Elevation ramp. Widened from the previous `sm | md | lg` triple — the
 * existing keys are unchanged in name so every current reader keeps working,
 * and `none`/`xs`/`xl` are new steps. Values are deliberately low-opacity and
 * cool-tinted: a "premium" surface reads as a crisp hairline plus a faint
 * shadow, not as a drop shadow.
 */
export const shadows: Record<'none' | 'xs' | 'sm' | 'md' | 'lg' | 'xl', ViewStyle> = {
  none: {},
  xs: {
    shadowColor: '#0b1220',
    shadowOpacity: 0.05,
    shadowOffset: { width: 0, height: 1 },
    shadowRadius: 2,
    elevation: 1,
  },
  sm: {
    shadowColor: '#0b1220',
    shadowOpacity: 0.06,
    shadowOffset: { width: 0, height: 1 },
    shadowRadius: 3,
    elevation: 1,
  },
  md: {
    shadowColor: '#0b1220',
    shadowOpacity: 0.08,
    shadowOffset: { width: 0, height: 4 },
    shadowRadius: 10,
    elevation: 3,
  },
  lg: {
    shadowColor: '#0b1220',
    shadowOpacity: 0.1,
    shadowOffset: { width: 0, height: 10 },
    shadowRadius: 20,
    elevation: 6,
  },
  xl: {
    shadowColor: '#0b1220',
    shadowOpacity: 0.14,
    shadowOffset: { width: 0, height: 20 },
    shadowRadius: 32,
    elevation: 10,
  },
};

/**
 * Keyboard/assistive focus indicator. The colour is supplied by the caller
 * from the active theme (`colors.primary`) because the ring must contrast with
 * whatever surface it lands on; only the geometry lives here.
 */
export const ring = {
  width: borderWidths.focus,
  /** Gap between the control edge and the ring, so the ring never clips. */
  offset: 2,
  /** Web-only spread used by `outline` fallbacks. */
  style: 'solid' as const,
} as const;

/**
 * Motion scale. New: the app previously animated ad-hoc (90–120ms inline in
 * `Button`) with no easing token. `prefers-reduced-motion` is honoured by
 * components choosing `motion.duration` vs `motion.durationInstant`; the
 * spring values are for the shared-value based transforms.
 */
export const motion = {
  /** Press-in feedback — must feel immediate. */
  durationInstant: 90,
  /** Standard state transition (hover, focus, press-out). */
  duration: 160,
  /** Larger surfaces (sheets, overlays). */
  durationSlow: 240,
  /** Scale applied to a control while pressed. */
  pressScale: 0.97,
  /** Standard cubic-bezier for state changes. */
  easing: [0.2, 0, 0, 1] as const,
  /** Decelerating curve for enter/overlay transitions. */
  easingEnter: [0, 0, 0, 1] as const,
} as const;

export const overlay = {
  /** Drawer/modal backdrop wash (was an inline Sidebar literal). */
  backdrop: 'rgba(0,0,0,0.36)',
  /** Hairline divider on card surfaces (was a SummaryBlock literal). */
  divider: 'rgba(0,0,0,0.06)',
  /** Pressed-row fill (was a TransactionsSheet literal). */
  pressed: '#f5f5f5',
  /** Input top inner shade (was an Input literal). */
  topShade: 'rgba(0,0,0,0.04)',
  /**
   * Focus ring wash, used as a low-alpha companion to the ring stroke so the
   * indicator reads on both light and dark surfaces without a second colour.
   */
  focusWash: 'rgba(11,18,32,0.10)',
} as const;

export const tokens = {
  spacing,
  radius,
  fontSizes,
  lineHeights,
  letterSpacing,
  textWeights,
  borderWidths,
  controlHeight,
  opacity,
  shadows,
  ring,
  motion,
  overlay,
} as const;

export type AppTokens = typeof tokens;
