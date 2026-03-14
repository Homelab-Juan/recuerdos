import { DEFAULT_THEME, themes, type ThemeColors, type ThemeName } from '@/ui/theme/themes';
import { tokens } from '@/ui/theme/tokens';
import { vars } from 'nativewind';
import React, { createContext, useCallback, useMemo, useState } from 'react';
import { View } from 'react-native';

type ThemeContextValue = {
  themeName: ThemeName;
  colors: ThemeColors;
  setTheme: (name: ThemeName) => void;
  toggleTheme: () => void;
  availableThemes: ThemeName[];
};

export const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

type ThemeProviderProps = {
  children: React.ReactNode;
};

const THEME_SEQUENCE: ThemeName[] = ['pastel', 'mint', 'sunset'];

export function ThemeProvider({ children }: ThemeProviderProps) {
  const [themeName, setThemeName] = useState<ThemeName>(DEFAULT_THEME);

  const setTheme = useCallback((name: ThemeName) => {
    setThemeName(name);
    // Reserved for persistence (SecureStore / backend profile preferences).
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeName((current) => {
      const index = THEME_SEQUENCE.indexOf(current);
      return THEME_SEQUENCE[(index + 1) % THEME_SEQUENCE.length];
    });
  }, []);

  const colors = themes[themeName].colors;

  const themeVars = useMemo(
    () =>
      vars({
        '--color-primary': colors.primary,
        '--color-primary-soft': colors.primarySoft,
        '--color-background': colors.background,
        '--color-card': colors.card,
        '--color-border': colors.border,
        '--color-text': colors.text,
        '--color-subtext': colors.subtext,
        '--color-success': colors.success,
        '--color-success-soft': colors.successSoft,
        '--color-danger': colors.danger,
        '--color-danger-soft': colors.dangerSoft,
        '--radius-sm': `${tokens.radius.sm}px`,
        '--radius-md': `${tokens.radius.md}px`,
        '--radius-lg': `${tokens.radius.lg}px`,
        '--radius-xl': `${tokens.radius.xl}px`,
      }),
    [colors],
  );

  const value = useMemo<ThemeContextValue>(
    () => ({
      themeName,
      colors,
      setTheme,
      toggleTheme,
      availableThemes: THEME_SEQUENCE,
    }),
    [themeName, colors, setTheme, toggleTheme],
  );

  return (
    <ThemeContext.Provider value={value}>
      <View style={[{ flex: 1 }, themeVars]}>{children}</View>
    </ThemeContext.Provider>
  );
}
