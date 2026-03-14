export type ThemeName = 'pastel' | 'mint' | 'sunset';

export type ThemeColors = {
  primary: string;
  primarySoft: string;
  background: string;
  card: string;
  border: string;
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
  colors: ThemeColors;
};

export const themes: Record<ThemeName, ThemeDefinition> = {
  pastel: {
    name: 'pastel',
    label: 'Pastel',
    colors: {
      primary: '#6B8AF7',
      primarySoft: '#E8EDFF',
      background: '#F6F7FB',
      card: '#FFFFFF',
      border: '#E3E8F5',
      text: '#2A324B',
      subtext: '#6E7894',
      success: '#2E9E79',
      successSoft: '#DCF5EC',
      danger: '#D85B70',
      dangerSoft: '#FCE8EC',
    },
  },
  mint: {
    name: 'mint',
    label: 'Mint',
    colors: {
      primary: '#3E9B87',
      primarySoft: '#DFF5EF',
      background: '#F3FAF8',
      card: '#FFFFFF',
      border: '#D6ECE6',
      text: '#1D3D36',
      subtext: '#5B7C74',
      success: '#2C9A68',
      successSoft: '#DBF4E8',
      danger: '#C8676B',
      dangerSoft: '#F9E4E5',
    },
  },
  sunset: {
    name: 'sunset',
    label: 'Sunset',
    colors: {
      primary: '#D9855D',
      primarySoft: '#FCE8DF',
      background: '#FFF8F4',
      card: '#FFFFFF',
      border: '#F3DDD1',
      text: '#4C322A',
      subtext: '#8A6B61',
      success: '#5D9A71',
      successSoft: '#E1F2E6',
      danger: '#C45A56',
      dangerSoft: '#FBE5E3',
    },
  },
};

export const DEFAULT_THEME: ThemeName = 'pastel';
