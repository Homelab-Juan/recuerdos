import { cupcakeBubble, modernBubble, type BubblePalette } from '@/shared/ui/theme/bubbleTokens';
import { M } from '@/shared/ui/theme/modernTokens';
import { V, VAction } from '@/shared/ui/theme/victorianTokens';

export type { BubblePalette };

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
  warning: string;
  actionEdit: string;
  actionDelete: string;
  surfaceContainerLowest?: string;
  surfaceContainerLow?: string;
  surfaceContainer?: string;
  surfaceContainerHigh?: string;
  surfaceContainerHighest?: string;
  surfaceBright?: string;
  onPrimary: string;
  onSecondary?: string;
  onSecondaryContainer?: string;
  onSurface?: string;
  outline?: string;
  outlineVariant?: string;
  surface?: string;
  shadow: string;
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
      shadow: '#000000',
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
      shadow: '#0f172a',
    },
    bubble: modernBubble,
    fonts: {
      display: { fontFamily: 'Manrope_700Bold', fontWeight: '700' },
      body: { fontFamily: 'Inter_400Regular', fontWeight: '400' },
    },
  },
};

export const DEFAULT_THEME: ThemeName = 'cupcake';
