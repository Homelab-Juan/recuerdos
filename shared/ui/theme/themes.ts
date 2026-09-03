import { M } from '@/shared/ui/theme/modernTokens';
import { V, VAction } from '@/shared/ui/theme/victorianTokens';

export type ThemeName = 'cupcake' | 'modern';

export type ThemeColors = {
  primary: string;
  primarySoft: string;
  primaryContainer?: string;
  onPrimaryContainer?: string;
  accent: string;
  accentSoft: string;
  background: string;
  card: string;
  cardAlt?: string;
  inputBg: string;
  border: string;
  navbar: string;
  text: string;
  subtext: string;
  success: string;
  successSoft: string;
  danger: string;
  dangerSoft: string;
  actionEdit: string;
  actionDelete: string;
  surfaceContainerLowest?: string;
  surfaceContainerLow?: string;
  surfaceContainer?: string;
  surfaceContainerHigh?: string;
  surfaceContainerHighest?: string;
  surfaceBright?: string;
  onPrimary?: string;
  onSecondary?: string;
  onSecondaryContainer?: string;
  onSurface?: string;
  outline?: string;
  outlineVariant?: string;
  surface?: string;
  shadow?: string;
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
  useWallpaper: boolean;
  fonts?: ThemeFonts;
};

export const themes: Record<ThemeName, ThemeDefinition> = {
  cupcake: {
    name: 'cupcake',
    label: 'Cupcake',
    useWallpaper: true,
    palette: [V.cream, V.creamLight, V.creamDark, V.gold, V.goldDark, V.text, V.textMuted],
    colors: {
      primary: V.goldDark,
      primarySoft: V.creamLight,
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
      success: '#6B8E6B',
      successSoft: '#E8F0E8',
      danger: '#A06050',
      dangerSoft: '#F2E6E3',
      actionEdit: VAction.editTint,
      actionDelete: VAction.deleteTint,
    },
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
    },
    fonts: {
      display: { fontFamily: 'Manrope_700Bold', fontWeight: '700' },
      body: { fontFamily: 'Inter_400Regular', fontWeight: '400' },
    },
  },
};

export const DEFAULT_THEME: ThemeName = 'cupcake';
