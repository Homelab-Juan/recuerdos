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
};

type ThemeDefinition = {
  name: ThemeName;
  label: string;
  palette: [string, string, string, string, string, string, string];
  colors: ThemeColors;
};

export const themes: Record<ThemeName, ThemeDefinition> = {
  cupcake: {
    name: 'cupcake',
    label: 'Cupcake',
    palette: ['#f4f0e8', '#f4f0e8', '#D9CDE4', '#F7C7D9', '#B9E3DD', '#A6CCE3', '#000000'],
    colors: {
      primary: '#A6CCE3',
      primarySoft: '#f4f0e8',
      accent: '#F7C7D9',
      accentSoft: '#FCE4EC',
      background: '#f4f0e8',
      card: '#f4f0e8',
      border: '#F7C7D9',
      navbar: '#D9CDE4',
      text: '#000000',
      subtext: '#000000',
      success: '#B9E3DD',
      successSoft: '#E0F2F1',
      danger: '#F7C7D9',
      dangerSoft: '#FCE4EC',
    },
  },
};

export const DEFAULT_THEME: ThemeName = 'cupcake';
