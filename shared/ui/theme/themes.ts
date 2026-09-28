import { cupcakeBubble, modernBubble, type BubblePalette } from '@/shared/ui/theme/bubbleTokens';
import { M, MD } from '@/shared/ui/theme/modernTokens';
import { V, VAction, VDepth } from '@/shared/ui/theme/victorianTokens';

export type { BubblePalette };

export type ThemeName = 'cupcake' | 'modern' | 'modern-dark';

/**
 * The single token contract for the frontend rebuild (plan §4.1, auth Q4).
 *
 * Every key is required: a theme is a pure value-set implementing this
 * contract, and no component may read a theme file directly — only these
 * slots via `useTheme()`. `chart` carries the data-series palette (pillar /
 * budget-status / health-trend colors) so dark mode and future skins inherit
 * correctness (plan §4.4); the per-component migration to it happens in the
 * domain batches, not here.
 *
 * Accessibility note: every text/surface pair in every theme here is asserted
 * at WCAG AA by `themes.contrast.test.ts`, which computes the ratios from
 * these values. It fails if a future retune drops a pair below threshold, so
 * the numbers below are not to be changed on eyeball alone.
 */
export type ThemeChartColors = {
  income: string;
  expense: string;
  savings: string;
  investment: string;
  /** Generic series color (non-pillar charts). */
  neutral: string;
  /** Axis/gridline color on card surfaces. Decorative, not a data series. */
  grid: string;
};

export type ThemeColors = {
  primary: string;
  primarySoft: string;
  primaryContainer: string;
  onPrimaryContainer: string;
  accent: string;
  accentSoft: string;
  background: string;
  card: string;
  cardAlt: string;
  inputBg: string;
  border: string;
  navbar: string;
  text: string;
  subtext: string;
  success: string;
  successSoft: string;
  danger: string;
  dangerSoft: string;
  warning: string;
  actionEdit: string;
  actionDelete: string;
  surfaceContainerLowest: string;
  surfaceContainerLow: string;
  surfaceContainer: string;
  surfaceContainerHigh: string;
  surfaceContainerHighest: string;
  surfaceBright: string;
  onPrimary: string;
  onSecondary: string;
  onSecondaryContainer: string;
  onSurface: string;
  outline: string;
  outlineVariant: string;
  surface: string;
  shadow: string;
  chart: ThemeChartColors;
};

type ThemeFonts = {
  display: { fontFamily: string; fontWeight: '400' | '700' };
  body: { fontFamily: string; fontWeight: '400' | '600' };
};

type ThemeDefinition = {
  name: ThemeName;
  label: string;
  palette: [string, string, string, string, string, string, string];
  colors: ThemeColors;
  bubble: BubblePalette;
  useWallpaper: boolean;
  fonts?: ThemeFonts;
};

export const themes: Record<ThemeName, ThemeDefinition> = {
  /**
   * Reference-only Victorian skin (auth Q4): kept so a stored `cupcake` value
   * resolves without a crash — it is NOT in the active list, NOT the default,
   * and NOT axe-gated. Retuned (cleaner ramp, darker ink) so it reads as a
   * deliberate alternative rather than as an unmaintained leftover; its
   * double-rule border ornament is now opt-in via `Victorian ornament` in the
   * primitives instead of being baked into every surface.
   */
  cupcake: {
    name: 'cupcake',
    label: 'Cupcake',
    useWallpaper: true,
    palette: [V.cream, V.creamLight, V.creamDark, V.gold, V.goldDark, V.text, V.textMuted],
    colors: {
      primary: V.goldDark,
      primarySoft: V.creamLight,
      primaryContainer: '#E8DCC4',
      onPrimaryContainer: '#3A3025',
      accent: V.gold,
      accentSoft: '#F2E9D6',
      background: V.cream,
      card: V.creamLight,
      cardAlt: V.creamDark,
      inputBg: '#F2EDE2',
      border: '#D6CCB8',
      navbar: V.creamLight,
      text: V.text,
      subtext: V.textMuted,
      success: '#33593B',
      successSoft: '#E1EDE3',
      danger: '#8E3527',
      dangerSoft: '#F3E0DB',
      // Amber dark enough for AA body text on every cream surface (4.7:1 on
      // the darkest container). Previously the only warning-styled line (the
      // sync stuck-queue notice) rendered in subtext for lack of this key.
      warning: '#6E5000',
      actionEdit: VAction.editTint,
      actionDelete: VAction.deleteTint,
      // White icon/text ink on the goldDark primary fill — the value every
      // `colors.onPrimary ?? '#fff'` fallback resolved to on cupcake.
      onPrimary: '#FFFFFF',
      onSecondary: '#FFFFFF',
      onSecondaryContainer: V.text,
      onSurface: V.text,
      outline: '#7D7261',
      outlineVariant: '#D6CCB8',
      surface: V.cream,
      surfaceContainerLowest: '#FBF8F1',
      surfaceContainerLow: V.creamLight,
      surfaceContainer: V.cream,
      surfaceContainerHigh: V.creamDark,
      surfaceContainerHighest: '#DED5C4',
      surfaceBright: V.creamLight,
      shadow: VDepth.shadowColor,
      chart: {
        income: '#2F7D4F',
        expense: '#A6382A',
        savings: '#3A5F9E',
        investment: '#9A6B12',
        neutral: V.textMuted,
        grid: '#D6CCB8',
      },
    },
    bubble: cupcakeBubble,
  },
  /**
   * "Northlight" (light) — the default theme. Cool neutral ramp, one cobalt
   * accent, teal reserved for non-interactive accents and chart series. See
   * `modernTokens.ts` for the direction and the contrast reasoning.
   */
  modern: {
    name: 'modern',
    label: 'Serene Pulse',
    useWallpaper: false,
    palette: [M.surface, M.surfaceContainerLow, M.primaryContainer, M.primary, M.secondaryContainer, M.secondary, M.onSurface],
    colors: {
      primary: M.primary,
      primarySoft: M.primaryContainer,
      primaryContainer: M.primaryContainer,
      onPrimaryContainer: M.onPrimaryContainer,
      accent: M.secondary,
      accentSoft: M.secondaryContainer,
      background: M.surface,
      card: M.surfaceContainerLow,
      cardAlt: M.surfaceContainer,
      inputBg: M.surfaceContainerLowest,
      border: M.outlineVariant,
      navbar: M.surfaceBright,
      text: M.onSurface,
      subtext: M.subtext,
      success: M.success,
      successSoft: M.successSoft,
      danger: M.danger,
      dangerSoft: M.dangerSoft,
      warning: M.warning,
      actionEdit: M.actionEdit,
      actionDelete: M.actionDelete,
      surfaceContainerLowest: M.surfaceContainerLowest,
      surfaceContainerLow: M.surfaceContainerLow,
      surfaceContainer: M.surfaceContainer,
      surfaceContainerHigh: M.surfaceContainerHigh,
      surfaceContainerHighest: M.surfaceContainerHighest,
      surfaceBright: M.surfaceBright,
      onPrimary: M.onPrimary,
      onSecondary: M.onSecondary,
      onSecondaryContainer: M.onSecondaryContainer,
      onSurface: M.onSurface,
      outline: M.outline,
      outlineVariant: M.outlineVariant,
      surface: M.surface,
      shadow: '#0B1220',
      // Data-series palette: pillar hues stay recognisable but are retuned to
      // the new accent family, each ≥3:1 on `card`. `grid` is a decorative
      // axis/gridline, deliberately lighter than `outline`.
      chart: {
        income: '#15803D',
        expense: '#B91C1C',
        savings: '#1D6FC0',
        investment: '#8A5A00',
        neutral: M.outline,
        grid: '#C7CEDA',
      },
    },
    bubble: modernBubble,
    fonts: {
      display: { fontFamily: 'Manrope_700Bold', fontWeight: '700' },
      body: { fontFamily: 'Inter_400Regular', fontWeight: '400' },
    },
  },
  /**
   * "Northlight Dark" — the same product on a dark ground, reached either by
   * the manual theme control or by following the system colour scheme when the
   * user has made no explicit choice (`ThemeProvider`). Hues mirror `modern`
   * rather than reusing light-mode hexes, and the dark cases are asserted by
   * `themes.contrast.test.ts`.
   */
  'modern-dark': {
    name: 'modern-dark',
    label: 'Serene Pulse oscuro',
    useWallpaper: false,
    palette: [
      MD.surface,
      MD.surfaceContainerLow,
      MD.primaryContainer,
      MD.primary,
      MD.secondaryContainer,
      MD.secondary,
      MD.onSurface,
    ],
    colors: {
      primary: MD.primary,
      primarySoft: MD.primaryContainer,
      primaryContainer: MD.primaryContainer,
      onPrimaryContainer: MD.onPrimaryContainer,
      accent: MD.secondary,
      accentSoft: MD.secondaryContainer,
      background: MD.surface,
      card: MD.surfaceContainerLow,
      cardAlt: MD.surfaceContainer,
      inputBg: '#11151B',
      border: MD.outlineVariant,
      navbar: MD.surfaceBright,
      text: MD.onSurface,
      subtext: MD.subtext,
      success: MD.success,
      successSoft: MD.successSoft,
      danger: MD.danger,
      dangerSoft: MD.dangerSoft,
      warning: MD.warning,
      actionEdit: MD.actionEdit,
      actionDelete: MD.actionDelete,
      surfaceContainerLowest: MD.surfaceContainerLowest,
      surfaceContainerLow: MD.surfaceContainerLow,
      surfaceContainer: MD.surfaceContainer,
      surfaceContainerHigh: MD.surfaceContainerHigh,
      surfaceContainerHighest: MD.surfaceContainerHighest,
      surfaceBright: MD.surfaceBright,
      onPrimary: MD.onPrimary,
      onSecondary: MD.onSecondary,
      onSecondaryContainer: MD.onSecondaryContainer,
      onSurface: MD.onSurface,
      outline: MD.outline,
      outlineVariant: MD.outlineVariant,
      surface: MD.surface,
      shadow: '#000000',
      // Dark-safe series colors: lightened counterparts of the modern light
      // series so they read on the #0E1116 family.
      chart: {
        income: '#4ADE80',
        expense: '#F87171',
        savings: '#60A5FA',
        investment: '#FBBF24',
        neutral: MD.subtext,
        grid: MD.outlineVariant,
      },
    },
    bubble: modernBubble,
    fonts: {
      display: { fontFamily: 'Manrope_700Bold', fontWeight: '700' },
      body: { fontFamily: 'Inter_400Regular', fontWeight: '400' },
    },
  },
};

export const DEFAULT_THEME: ThemeName = 'modern';

/**
 * Theme reached when the system reports a dark colour scheme. The light case
 * resolves to `DEFAULT_THEME`, so there is exactly one place that decides the
 * default. `ThemeProvider` only reaches for this pair when the user has made
 * no explicit choice — a stored `ui.theme.name` always wins.
 */
export const SYSTEM_DARK_THEME: ThemeName = 'modern-dark';
