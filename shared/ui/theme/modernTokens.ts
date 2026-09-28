/**
 * `modern` — "Northlight" (light) palette.
 *
 * Direction: a cool, near-neutral surface ramp (the previous `modern` used a
 * warm parchment `#F5F0E8` for `surface`, which is what made the *default*
 * theme read as dated even after the Victorian skin was retired), one
 * confident cobalt accent, and a teal secondary reserved for non-text accents
 * and chart series so charts stay separable from the UI.
 *
 * Every text/surface pair below is asserted at WCAG AA (4.5:1) and every
 * focus-ring/graphic pair at 3:1 by `themes.contrast.test.ts`, which computes
 * the ratios from these values rather than trusting them.
 */
export const M = {
  // ── Neutral surface ramp (cool grey, very slightly blue) ──────────────────
  surface: '#F7F8FA',
  surfaceContainerLowest: '#FFFFFF',
  surfaceContainerLow: '#FFFFFF',
  surfaceContainer: '#F1F4F8',
  surfaceContainerHigh: '#E9EDF3',
  surfaceContainerHighest: '#E0E5EC',
  surfaceBright: '#FFFFFF',

  // ── Ink ───────────────────────────────────────────────────────────────────
  onSurface: '#14171C',
  /** Body secondary ink. Decoupled from `outline` so text and graphics can
   *  hold different thresholds: text needs 4.5:1, boundaries need 3:1. */
  subtext: '#545C66',
  outline: '#767E8A',
  outlineVariant: '#DCE1E8',

  // ── Accent: cobalt (primary action family) ────────────────────────────────
  primary: '#2B4FC7',
  onPrimary: '#FFFFFF',
  primaryContainer: '#E6ECFB',
  onPrimaryContainer: '#1B2E6E',

  // ── Secondary: teal, for accents and non-interactive emphasis ─────────────
  secondary: '#0E7490',
  onSecondary: '#FFFFFF',
  secondaryContainer: '#DFF1F5',
  onSecondaryContainer: '#0B3A45',

  // ── Semantics ─────────────────────────────────────────────────────────────
  // Staggered by LIGHTNESS (success darkest → danger lightest) so the three
  // stay separable when hue collapses under protanopia/deuteranopia, and all
  // three clear 4.5:1 on every surface in the ramp including
  // `surfaceContainerHighest`.
  success: '#0A6E44',
  successSoft: '#DDF0E5',
  danger: '#8C1A10',
  dangerSoft: '#F7E2DF',
  warning: '#8A5A00',

  /** Soft amber fill (button/icon backgrounds). Must stay light: it is used as
   *  a *surface* under `onSurface` ink, so it cannot also serve as a text
   *  colour at AA. See `themes.contrast.test.ts` for the asserted pairs. */
  actionEdit: '#FBEEDC',
  actionDelete: '#F7E3E0',
} as const;

/**
 * `modern-dark` — "Northlight Dark".
 *
 * Previously a warm greenish-black family (`#161814`) with an amber primary,
 * which did not read as the same product as the light theme. It is now the
 * same neutral ramp inverted and hue-matched to `M`: cobalt lightens to
 * `#7FA6F5` for the accent, teal lightens for the secondary, and the
 * semantics mirror the light theme's roles rather than reusing light-mode
 * hexes.
 */
export const MD = {
  // ── Neutral surface ramp (cool near-black, same hue family as `M`) ────────
  surface: '#0E1116',
  surfaceContainerLowest: '#080A0E',
  surfaceContainerLow: '#161A21',
  surfaceContainer: '#1C212A',
  surfaceContainerHigh: '#232933',
  surfaceContainerHighest: '#2B323D',
  surfaceBright: '#12161C',

  // ── Ink ───────────────────────────────────────────────────────────────────
  onSurface: '#E9EDF3',
  subtext: '#A3ADBB',
  outline: '#7C8797',
  outlineVariant: '#2A313B',

  // ── Accent: cobalt, lightened for a dark ground ───────────────────────────
  primary: '#7FA6F5',
  onPrimary: '#0B1220',
  primaryContainer: '#1B2942',
  onPrimaryContainer: '#C3D6FF',

  // ── Secondary: teal, lightened for a dark ground ──────────────────────────
  secondary: '#5EC8D8',
  onSecondary: '#052026',
  secondaryContainer: '#10333A',
  onSecondaryContainer: '#A8E5EE',

  // ── Semantics (same roles as `M`, retuned for a dark ground) ──────────────
  success: '#4FD68F',
  successSoft: '#14342A',
  danger: '#FF8F7E',
  dangerSoft: '#3A1F1F',
  warning: '#F2CE5C',

  /** Soft fills sit in the dark family so `onSurface` ink stays legible. */
  actionEdit: '#3A2E1B',
  actionDelete: '#3A1F1F',
} as const;
