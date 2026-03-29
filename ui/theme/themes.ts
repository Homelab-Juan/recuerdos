import { V } from '@/ui/theme/victorianTokens';
import { M } from '@/ui/theme/modernTokens';

export type ThemeName = 'cupcake' | 'modern';

export type ThemeColors = {
  primary: string;
  primarySoft: string;
  accent: string;
  accentSoft: string;
  background: string;
  card: string;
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
  surfaceContainerLow?: string;
  surfaceContainer?: string;
  surfaceBright?: string;
  onPrimary?: string;
  onSurface?: string;
  outline?: string;
  outlineVariant?: string;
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
      border: V.gold,
      navbar: V.creamLight,
      text: V.text,
      subtext: V.textMuted,
      success: V.goldDark,
      successSoft: V.cream,
      danger: V.goldDark,
      dangerSoft: V.cream,
      actionEdit: '#E0F2F1',
      actionDelete: '#FCE4EC',
    },
  },
  modern: {
    name: 'modern',
    label: 'Modern Apothecary',
    useWallpaper: false,
    palette: [M.surface, M.surfaceContainerLow, M.primary, M.primaryContainer, M.secondary, M.tertiary, M.onSurface],
    colors: {
      primary: M.primary,
      primarySoft: M.successSoft,
      accent: M.tertiary,
      accentSoft: M.surfaceContainerLow,
      background: M.surface,
      card: M.surfaceContainerLow,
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
      surfaceContainerLow: M.surfaceContainerLow,
      surfaceContainer: M.surfaceContainer,
      surfaceBright: M.surfaceBright,
      onPrimary: M.onPrimary,
      onSurface: M.onSurface,
      outline: M.outline,
      outlineVariant: M.outlineVariant,
    },
    fonts: {
      display: { fontFamily: 'Newsreader_700Bold', fontWeight: '700' },
      body: { fontFamily: 'WorkSans_400Regular', fontWeight: '400' },
    },
  },
};

export const DEFAULT_THEME: ThemeName = 'cupcake';
