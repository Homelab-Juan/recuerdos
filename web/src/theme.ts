import { createTheme } from '@mantine/core';

/**
 * Recuerdos design tokens (redesign task 01; SPEC Tokens + DECISIONS
 * D2/D3/D8, ADR 0015 D5). Mantine 9 maps tokens via `createTheme`
 * plus the provider's `cssVariablesResolver` (verified against the
 * installed @mantine/core 9.9.1 types — there is no `cssVariables`
 * field on the theme override in v9).
 *
 * Dark values are the SPEC's verbatim. Light values are derived
 * role-by-role; measured WCAG contrast (computed 2026-12-13):
 * text on bg 16.16:1, text on surface 17.63:1, muted on surface
 * 6.27:1 (on bg 5.75:1), soft on surface 8.82:1, finance accent
 * (white on #0E7A5F) 5.29:1, health accent (white on #B84A33)
 * 5.17:1, chip info 6.24:1, chip ok 5.74:1, chip purple 6.23:1,
 * danger 6.15:1, ok status on surface 4.92:1 — all text roles ≥4.5:1.
 * Dark spec pairs likewise pass (text 15.35:1, muted 6.48:1, soft
 * 9.00:1, accents 9.47:1 / 8.10:1 on-accent).
 */
export const rzTokens = {
  dark: {
    bg: '#121416',
    topbar: '#15181B',
    surface: '#1A1D20',
    surface2: '#22262A',
    border: '#2C3136',
    text: '#ECEAE4',
    textMuted: '#9AA1A8',
    textSoft: '#B3B9BF',
    accentFinance: '#5FD4B8',
    accentFinanceFg: '#0B1F1A',
    accentHealth: '#F29B8B',
    accentHealthFg: '#2A1511',
    accentGlobalBg: '#ECEAE4',
    accentGlobalFg: '#121416',
    ok: '#3DDC97',
    chipInfoBg: '#16314A',
    chipInfoFg: '#8CC4F5',
    chipOkBg: '#123D2B',
    chipOkFg: '#5EE0A0',
    chipPurpleBg: '#2A2540',
    chipPurpleFg: '#C4B5F5',
    dangerBg: '#3A1616',
    dangerFg: '#FFB4B4',
    dangerBorder: '#5A2A2A',
    error: '#FFB4B4',
  },
  light: {
    bg: '#F6F5F1',
    topbar: '#FBFAF7',
    surface: '#FFFFFF',
    surface2: '#ECE9E1',
    border: '#D9D5C9',
    text: '#17191B',
    textMuted: '#5A6169',
    textSoft: '#454B52',
    accentFinance: '#0E7A5F',
    accentFinanceFg: '#FFFFFF',
    accentHealth: '#B84A33',
    accentHealthFg: '#FFFFFF',
    accentGlobalBg: '#17191B',
    accentGlobalFg: '#FFFFFF',
    ok: '#12805C',
    chipInfoBg: '#E3EEFA',
    chipInfoFg: '#175A8A',
    chipOkBg: '#DFF5E9',
    chipOkFg: '#116B3F',
    chipPurpleBg: '#E9E4FA',
    chipPurpleFg: '#5B3FA8',
    dangerBg: '#FBE7E7',
    dangerFg: '#A32727',
    dangerBorder: '#E0AEAE',
    error: '#B42318',
  },
} as const;

/** Shade index 4 is the domain accent in both tuples (dark-scheme values;
 *  light accents live in the --rz-accent CSS variables, theme.css). */
export const rzFinanceTuple = [
  '#EAFBF5',
  '#D3F9ED',
  '#AFEFDB',
  '#85E5CA',
  '#5FD4B8',
  '#42CBA7',
  '#2FA98A',
  '#208468',
  '#155F4B',
  '#0B1F1A',
] as const;

export const rzHealthTuple = [
  '#FEF3EF',
  '#FBE0D7',
  '#F8C2AE',
  '#F5A78C',
  '#F29B8B',
  '#E9846B',
  '#DE6B4F',
  '#C25338',
  '#8F3A26',
  '#2A1511',
] as const;

export const theme = createTheme({
  // Single font definition site is the --font-sans token (theme.css, D2).
  fontFamily: 'var(--font-sans)',
  fontFamilyMonospace: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  headings: {
    sizes: {
      h1: { fontSize: '1.75rem', fontWeight: '700', lineHeight: '1.25' },
      h2: { fontSize: '1rem', fontWeight: '600', lineHeight: '1.45' },
    },
  },
  // body (md) 14px per SPEC; sm is the 13px label size.
  fontSizes: { xs: '0.75rem', sm: '0.8125rem', md: '0.875rem', lg: '1.125rem', xl: '1.25rem' },
  // md = control radius 10px (default), lg = card radius 14px.
  radius: { xs: '0.375rem', sm: '0.5rem', md: '0.625rem', lg: '0.875rem', xl: '1.125rem' },
  defaultRadius: 'md',
  colors: {
    finance: [...rzFinanceTuple],
    health: [...rzHealthTuple],
  },
  // SPEC: respect prefers-reduced-motion (Mantine default is false).
  respectReducedMotion: true,
});

/** Maps the token roles onto Mantine's own CSS variables so Mantine
 *  components (Paper/Card borders, dimmed text, body bg) inherit the
 *  redesign palette without per-component color props. */
export function rzCssVariablesResolver() {
  return {
    variables: {},
    dark: {
      '--mantine-color-body': rzTokens.dark.bg,
      '--mantine-color-default': rzTokens.dark.surface,
      '--mantine-color-default-hover': rzTokens.dark.surface2,
      '--mantine-color-default-border': rzTokens.dark.border,
      '--mantine-color-default-color': rzTokens.dark.text,
      '--mantine-color-text': rzTokens.dark.text,
      '--mantine-color-dimmed': rzTokens.dark.textMuted,
      '--mantine-color-error': rzTokens.dark.error,
    },
    light: {
      '--mantine-color-body': rzTokens.light.bg,
      '--mantine-color-default': rzTokens.light.surface,
      '--mantine-color-default-hover': rzTokens.light.surface2,
      '--mantine-color-default-border': rzTokens.light.border,
      '--mantine-color-default-color': rzTokens.light.text,
      '--mantine-color-text': rzTokens.light.text,
      '--mantine-color-dimmed': rzTokens.light.textMuted,
      '--mantine-color-error': rzTokens.light.error,
    },
  };
}
