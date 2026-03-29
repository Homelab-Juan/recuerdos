import { getStringItem, setStringItem } from '@/src/lib/mmkv';
import { DEFAULT_THEME, themes, type ThemeColors, type ThemeName } from '@/ui/theme/themes';
import { tokens } from '@/ui/theme/tokens';
import { vars } from 'nativewind';
import React, { createContext, useCallback, useEffect, useMemo, useState } from 'react';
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

const THEME_SEQUENCE: ThemeName[] = ['cupcake'];
const THEME_STORAGE_KEY = 'ui.theme.name';

function isThemeName(value: string | null): value is ThemeName {
  return value !== null && value in themes;
}

async function readStoredTheme(): Promise<ThemeName | null> {
  const value = getStringItem(THEME_STORAGE_KEY) ?? null;
  return isThemeName(value) ? value : null;
}

async function persistTheme(name: ThemeName) {
  setStringItem(THEME_STORAGE_KEY, name);
}

export function ThemeProvider({ children }: ThemeProviderProps) {
  const [themeName, setThemeName] = useState<ThemeName>(DEFAULT_THEME);

  useEffect(() => {
    let isMounted = true;

    const hydrateTheme = async () => {
      try {
        const storedTheme = await readStoredTheme();
        if (isMounted && storedTheme) {
          setThemeName(storedTheme);
        }
      } catch {
        // Ignore storage errors and keep default theme.
      }
    };

    void hydrateTheme();

    return () => {
      isMounted = false;
    };
  }, []);

  const setTheme = useCallback((name: ThemeName) => {
    setThemeName(name);
    void persistTheme(name);
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeName((current) => {
      const index = THEME_SEQUENCE.indexOf(current);
      const nextTheme = THEME_SEQUENCE[(index + 1) % THEME_SEQUENCE.length];
      void persistTheme(nextTheme);
      return nextTheme;
    });
  }, []);

  const themeDef = themes[themeName];
  const useVictorian = (themeDef as any)?.useVictorianWallpaper ?? false;
  const colors = useVictorian ? { ...themeDef.colors, background: 'transparent' } : themeDef.colors;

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
        '--color-action-edit': colors.actionEdit,
        '--color-action-delete': colors.actionDelete,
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
