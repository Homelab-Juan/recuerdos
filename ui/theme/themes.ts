import { V } from '@/ui/theme/victorianTokens';

export type ThemeName = 'cupcake';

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
};

type ThemeDefinition = {
  name: ThemeName;
  label: string;
  palette: [string, string, string, string, string, string, string];
  colors: ThemeColors;
  useVictorianWallpaper?: boolean;
};

export const themes: Record<ThemeName, ThemeDefinition> = {
  cupcake: {
    name: 'cupcake',
    label: 'Cupcake',
    useVictorianWallpaper: true,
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
};

export const DEFAULT_THEME: ThemeName = 'cupcake';
