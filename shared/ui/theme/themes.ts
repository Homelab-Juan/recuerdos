import { cupcakeBubble, modernBubble, type BubblePalette } from '@/shared/ui/theme/bubbleTokens';
import { M } from '@/shared/ui/theme/modernTokens';
import { V, VAction } from '@/shared/ui/theme/victorianTokens';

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
 */
export type ThemeChartColors = {
  income: string;
  expense: string;
  savings: string;
  investment: string;
  /** Generic series color (non-pillar charts). */
  neutral: string;
  /** Axis/gridline color on card surfaces. */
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
   * @deprecated Reference-only Victorian skin (auth Q4): kept so a stored
   * `cupcake` value resolves without a crash — it is NOT in the active list,
   * NOT the default, and NOT axe-gated. Every newly-required contract key
   * below is filled with the value the pre-contract fallback chain resolved
   * to, so stored-cupcake pixels do not move.
   */
  cupcake: {
    name: 'cupcake',
    label: 'Cupcake',
    useWallpaper: true,
    palette: [V.cream, V.creamLight, V.creamDark, V.gold, V.goldDark, V.text, V.textMuted],
    colors: {
      primary: V.goldDark,
      primarySoft: V.creamLight,
      primaryContainer: V.creamLight,
      onPrimaryContainer: V.text,
      accent: V.gold,
      accentSoft: V.cream,
      background: V.cream,
      card: V.creamLight,
      cardAlt: V.creamDark,
      inputBg: '#EDE8DC',
      border: V.gold,
      navbar: V.creamLight,
      text: V.text,
      subtext: V.textMuted,
      success: '#526E52',
      successSoft: '#E8F0E8',
      danger: '#7F473B',
      dangerSoft: '#F2E6E3',
      // Amber dark enough for AA body text on cream card/background
      // (5.7/5.2:1). Previously the only warning-styled line (the sync
      // stuck-queue notice) rendered in subtext for lack of this key.
      warning: '#7A5A00',
      actionEdit: VAction.editTint,
      actionDelete: VAction.deleteTint,
      // White icon/text ink on the goldDark primary fill — the value every
      // `colors.onPrimary ?? '#fff'` fallback resolved to on cupcake.
      onPrimary: '#FFFFFF',
      onSecondary: V.text,
      onSecondaryContainer: V.text,
      onSurface: V.text,
      outline: V.gold,
      outlineVariant: V.gold,
      surface: V.cream,
      surfaceContainerLowest: V.creamLight,
      surfaceContainerLow: V.creamLight,
      surfaceContainer: V.creamLight,
      surfaceContainerHigh: V.creamLight,
      surfaceContainerHighest: V.creamLight,
      surfaceBright: V.creamLight,
      shadow: '#000000',
      chart: {
        income: '#22C55E',
        expense: '#EF4444',
        savings: '#3B82F6',
        investment: '#F59E0B',
        neutral: V.textMuted,
        grid: V.gold,
      },
    },
    bubble: cupcakeBubble,
  },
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
      inputBg: '#F0EFEC',
      border: M.outlineVariant,
      navbar: M.surfaceBright,
      text: M.onSurface,
      subtext: M.outline,
      success: M.success,
      successSoft: M.successSoft,
      danger: M.danger,
      dangerSoft: M.dangerSoft,
      // Same AA-verified amber as cupcake (5.8/5.6:1 on modern surfaces).
      warning: '#7A5A00',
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
      shadow: '#0f172a',
      // Data-series palette: byte-identical to PILLAR_COLORS (income/
      // expense/savings/investment) with the modern outline tones for
      // neutral/grid — no pixel change until components migrate to the slot
      // (Finance/Health batches, plan §4.4).
      chart: {
        income: '#22C55E',
        expense: '#EF4444',
        savings: '#3B82F6',
        investment: '#F59E0B',
        neutral: M.outline,
        grid: M.outlineVariant,
      },
    },
    bubble: modernBubble,
    fonts: {
      display: { fontFamily: 'Manrope_700Bold', fontWeight: '700' },
      body: { fontFamily: 'Inter_400Regular', fontWeight: '400' },
    },
  },
  /**
   * Serene Pulse dark (auth Q4). Dark surfaces in the #161814 family, light
   * text, warmed primary; AA-targeted (verified by `themes.contrast.test.ts`
   * dark cases). `bubble` reuses `modernBubble` (documented; bubble visuals
   * revisited in domain batches if needed).
   */
  'modern-dark': {
    name: 'modern-dark',
    label: 'Serene Pulse oscuro',
    useWallpaper: false,
    palette: [
      '#161814',
      '#1C1F1A',
      '#4A3A26',
      '#C89B5A',
      '#1E3A37',
      '#6FB5AE',
      '#E8ECE5',
    ],
    colors: {
      primary: '#C89B5A',
      primarySoft: '#4A3A26',
      primaryContainer: '#4A3A26',
      onPrimaryContainer: '#E8C9A0',
      accent: '#6FB5AE',
      accentSoft: '#1E3A37',
      background: '#161814',
      card: '#1C1F1A',
      cardAlt: '#21241E',
      inputBg: '#21241E',
      border: '#3E4A43',
      navbar: '#1A1D18',
      text: '#E8ECE5',
      subtext: '#9AA89F',
      success: '#6FB5AE',
      successSoft: '#1E3A37',
      danger: '#E08A6F',
      dangerSoft: '#3A231C',
      // Dark-mode amber, AA on all dark surfaces (≥7:1).
      warning: '#D4A72C',
      actionEdit: '#4A3A26',
      actionDelete: '#3A231C',
      surfaceContainerLowest: '#10120E',
      surfaceContainerLow: '#1C1F1A',
      surfaceContainer: '#21241E',
      surfaceContainerHigh: '#282B25',
      surfaceContainerHighest: '#30332C',
      surfaceBright: '#1A1D18',
      onPrimary: '#241C10',
      onSecondary: '#10201E',
      onSecondaryContainer: '#B8E1DD',
      onSurface: '#E8ECE5',
      outline: '#9AA89F',
      outlineVariant: '#3E4A43',
      surface: '#161814',
      shadow: '#000000',
      // Dark-safe series colors: lightened variants of the modern light
      // series so they read on the #161814 family.
      chart: {
        income: '#4ADE80',
        expense: '#F87171',
        savings: '#60A5FA',
        investment: '#FBBF24',
        neutral: '#9AA89F',
        grid: '#3E4A43',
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
