import { getStringItem, setStringItem } from '@/lib/kvStore';
import {
  DEFAULT_THEME,
  SYSTEM_DARK_THEME,
  themes,
  type ThemeColors,
  type ThemeName,
} from '@/shared/ui/theme/themes';
import { tokens } from '@/shared/ui/theme/tokens';
import { VFont } from '@/shared/ui/theme/victorianTokens';
import { VariableContextProvider, vars } from 'nativewind';
import React, { createContext, useCallback, useMemo, useState } from 'react';
import { Platform, useColorScheme, View } from 'react-native';
import { useEffect } from 'react';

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
  /**
   * True when no theme has been chosen explicitly and the active theme is
   * therefore following the OS colour scheme (`userInterfaceStyle:
   * automatic`). An explicit choice — including a legacy stored `cupcake` —
   * pins the theme and this becomes false.
   */
  followsSystemColorScheme: boolean;
};

export const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

type ThemeProviderProps = {
  children: React.ReactNode;
};

// Active list (auth Q4): modern-only. `cupcake` stays defined in `themes` so
// stored values resolve without a crash, but it is never in this sequence.
const THEME_SEQUENCE: ThemeName[] = ['modern', 'modern-dark'];
const THEME_STORAGE_KEY = 'ui.theme.name';

function isThemeName(value: string | null): value is ThemeName {
  return value !== null && value in themes;
}

function readStoredTheme(): ThemeName | null {
  const value = getStringItem(THEME_STORAGE_KEY) ?? null;
  return isThemeName(value) ? value : null;
}

function persistTheme(name: ThemeName) {
  setStringItem(THEME_STORAGE_KEY, name);
}

/**
 * Maps an OS colour scheme onto the modern light/dark pair. Anything that is
 * not an explicit `'dark'` — including RN's `'unspecified'` and the `null`
 * returned during SSR/hydration — resolves to the default light theme.
 */
export function systemThemeFor(colorScheme: string | null | undefined): ThemeName {
  return colorScheme === 'dark' ? SYSTEM_DARK_THEME : DEFAULT_THEME;
}

export function ThemeProvider({ children }: ThemeProviderProps) {
  // `null` means "no explicit choice yet", so the theme follows the OS colour
  // scheme. The app declares `userInterfaceStyle: automatic` but previously
  // picked light/dark only by hand, which left a dark-mode user on a light UI.
  //
  // Any stored value — including a legacy `cupcake` — is an explicit choice and
  // wins over the system, and it is never overwritten by this provider. Only
  // the *fallback* follows the system, so upgrading never changes the theme of
  // somebody who already picked one.
  const [manualTheme, setManualTheme] = useState<ThemeName | null>(() =>
    Platform.OS === 'web' ? null : readStoredTheme(),
  );
  const colorScheme = useColorScheme();

  // Browser static rendering has no access to the user's localStorage, so the
  // web path stays `null` until after hydration: the server and the first
  // client render agree (systemThemeFor(null) === DEFAULT_THEME) and the stored
  // value is applied in the effect below. Native storage is synchronous, which
  // keeps startup fast with no flash.
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const storedTheme = readStoredTheme();
    if (storedTheme) setManualTheme(storedTheme);
  }, []);

  const followsSystemColorScheme = manualTheme === null;
  const themeName = manualTheme ?? systemThemeFor(colorScheme);

  const setTheme = useCallback((name: ThemeName) => {
    setManualTheme(name);
    persistTheme(name);
  }, []);

  const toggleTheme = useCallback(() => {
    setManualTheme((current) => {
      const base = current ?? systemThemeFor(colorScheme);
      const index = THEME_SEQUENCE.indexOf(base);
      const nextTheme = THEME_SEQUENCE[(index + 1) % THEME_SEQUENCE.length];
      persistTheme(nextTheme);
      return nextTheme;
    });
  }, [colorScheme]);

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
        '--color-accent': colors.accent,
        '--color-accent-soft': colors.accentSoft,
        '--color-background': colors.background,
        '--color-card': colors.card,
        '--color-card-alt': colors.cardAlt ?? colors.card,
        '--color-input-bg': colors.inputBg,
        '--color-navbar': colors.navbar,
        '--color-border': colors.border,
        '--color-text': colors.text,
        '--color-subtext': colors.subtext,
        '--color-success': colors.success,
        '--color-success-soft': colors.successSoft,
        '--color-danger': colors.danger,
        '--color-danger-soft': colors.dangerSoft,
        '--color-warning': colors.warning,
        '--color-action-edit': colors.actionEdit,
        '--color-action-delete': colors.actionDelete,
        '--color-surface-container-low': colors.surfaceContainerLow ?? colors.card,
        '--color-surface-container': colors.surfaceContainer ?? colors.card,
        '--color-surface-container-lowest': colors.surfaceContainerLowest ?? colors.card,
        '--color-surface-container-high': colors.surfaceContainerHigh ?? colors.card,
        '--color-surface-container-highest': colors.surfaceContainerHighest ?? colors.card,
        '--color-surface': colors.surface ?? colors.background,
        '--color-shadow': colors.shadow ?? '#0f172a',
        '--color-surface-bright': colors.surfaceBright ?? colors.card,
        '--color-on-primary': colors.onPrimary ?? colors.card,
        '--color-on-secondary': colors.onSecondary ?? colors.text,
        '--color-on-secondary-container': colors.onSecondaryContainer ?? colors.text,
        '--color-on-surface': colors.onSurface ?? colors.text,
        '--color-outline': colors.outline ?? colors.border,
        '--color-outline-variant': colors.outlineVariant ?? colors.border,
        '--radius-sm': `${tokens.radius.sm}px`,
        '--radius-md': `${tokens.radius.md}px`,
        '--radius-lg': `${tokens.radius.lg}px`,
        '--radius-xl': `${tokens.radius.xl}px`,
        '--radius-full': `${tokens.radius.full}px`,
      }),
    [colors],
  );

  // react-native-web renders <Modal> portals into document.body, escaping this
  // provider's subtree. Tailwind v4 utilities resolve `var(--color-*)` at the
  // element's scope, so without root-scoped vars every theme-colored border
  // inside a modal falls back to currentColor (black) and every bg-* to
  // transparent. Publish the same vars on <html> so all portals inherit them;
  // the provider View below keeps them for first paint and for native.
  React.useLayoutEffect(() => {
    if (Platform.OS !== 'web') return;
    if (typeof document === 'undefined') return;
    const rootStyle = document.documentElement.style;
    for (const [key, value] of Object.entries(themeVars)) {
      rootStyle.setProperty(key, String(value));
    }
    return () => {
      for (const key of Object.keys(themeVars)) {
        rootStyle.removeProperty(key);
      }
    };
  }, [themeVars]);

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
      followsSystemColorScheme,
    }),
    [themeName, colors, themeFonts, setTheme, toggleTheme, useWallpaper, followsSystemColorScheme],
  );

  const appView = <View style={[{ flex: 1 }, themeVars]}>{children}</View>;

  // react-native-css resolves `var(--color-*)` in className styles on native
  // from the VariableContext, not from an inline vars() style (that only
  // reaches descendants on web). Without the provider every theme-colored
  // border on native falls back to the platform default (black).
  if (Platform.OS === 'web') {
    return <ThemeContext.Provider value={value}>{appView}</ThemeContext.Provider>;
  }

  return (
    <ThemeContext.Provider value={value}>
      <VariableContextProvider value={themeVars}>{appView}</VariableContextProvider>
    </ThemeContext.Provider>
  );
}
