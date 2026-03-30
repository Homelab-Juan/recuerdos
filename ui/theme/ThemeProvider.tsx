import { getStringItem, setStringItem } from '@/src/lib/mmkv';
import { DEFAULT_THEME, themes, type ThemeColors, type ThemeName } from '@/ui/theme/themes';
import { VFont } from '@/ui/theme/victorianTokens';
import { tokens } from '@/ui/theme/tokens';
import { vars } from 'nativewind';
import React, { createContext, useCallback, useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';

type ThemeFonts = {
  display: { fontFamily: string; fontWeight: '400' | '600' | '700' };
  body: { fontFamily: string; fontWeight: '400' | '600' | '700' };
  label: { fontFamily: string; fontWeight: '400' | '600' | '700'; letterSpacing?: number };
};

type ThemeContextValue = {
  themeName: ThemeName;
  colors: ThemeColors;
  fonts: ThemeFonts;
  setTheme: (name: ThemeName) => void;
  toggleTheme: () => void;
  availableThemes: ThemeName[];
  useWallpaper: boolean;
};

export const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

type ThemeProviderProps = {
  children: React.ReactNode;
};

const THEME_SEQUENCE: ThemeName[] = ['cupcake', 'modern'];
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
  const useWallpaper = themeDef.useWallpaper;

  const colors = useMemo(
    () => (useWallpaper ? { ...themeDef.colors, background: 'transparent' } : themeDef.colors),
    [themeDef.colors, useWallpaper],
  );

  const themeVars = useMemo(
    () =>
      vars({
        '--color-primary': colors.primary,
        '--color-primary-soft': colors.primarySoft,
        '--color-primary-container': colors.primaryContainer ?? colors.primarySoft,
        '--color-on-primary-container': colors.onPrimaryContainer ?? colors.text,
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
        '--color-surface-container-low': colors.surfaceContainerLow ?? colors.card,
        '--color-surface-container': colors.surfaceContainer ?? colors.card,
        '--color-surface-bright': colors.surfaceBright ?? colors.card,
        '--color-on-primary': colors.onPrimary ?? colors.card,
        '--color-on-surface': colors.onSurface ?? colors.text,
        '--color-outline': colors.outline ?? colors.border,
        '--color-outline-variant': colors.outlineVariant ?? colors.border,
        '--radius-sm': `${tokens.radius.sm}px`,
        '--radius-md': `${tokens.radius.md}px`,
        '--radius-lg': `${tokens.radius.lg}px`,
        '--radius-xl': `${tokens.radius.xl}px`,
      }),
    [colors],
  );

  const themeFonts: ThemeFonts = useMemo(
    () =>
      themeDef.fonts
        ? {
            display: themeDef.fonts.display,
            body: themeDef.fonts.body,
            label: { ...themeDef.fonts.body, fontWeight: '600', letterSpacing: 0.3 },
          }
        : {
            display: { fontFamily: VFont.heading.fontFamily, fontWeight: VFont.heading.fontWeight },
            body: { fontFamily: VFont.body.fontFamily, fontWeight: VFont.body.fontWeight },
            label: { fontFamily: VFont.label.fontFamily, fontWeight: VFont.label.fontWeight, letterSpacing: VFont.label.letterSpacing },
          },
    [themeDef.fonts],
  );

  const value = useMemo<ThemeContextValue>(
    () => ({
      themeName,
      colors,
      fonts: themeFonts,
      setTheme,
      toggleTheme,
      availableThemes: THEME_SEQUENCE,
      useWallpaper,
    }),
    [themeName, colors, themeFonts, setTheme, toggleTheme, useWallpaper],
  );

  return (
    <ThemeContext.Provider value={value}>
      <View style={[{ flex: 1 }, themeVars]}>{children}</View>
    </ThemeContext.Provider>
  );
}
