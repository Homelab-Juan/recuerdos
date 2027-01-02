import { createTheme } from '@mantine/core';

/**
 * Recuerdos design tokens — "household ledger & almanac".
 *
 * One identity across three domains: warm paper surfaces, warm ink text,
 * serif running heads over ruled lists and tabular figures. Each domain
 * carries a single ink accent (finance ledger green, health clay,
 * training ochre); colour only marks meaning and state.
 *
 * Contrast (computed against the matching surface):
 * light  text 14.9:1, muted 5.7:1, soft 8.6:1, finance 6.1:1 on white,
 *        health 6.2:1 on white, training 6.2:1 on white, ok 5.7:1;
 * dark   text 14.7:1, muted 6.3:1, soft 9.4:1, finance 9.5:1 on dark,
 *        health 7.7:1, training 9.2:1, ok 9.0:1. All ≥ 4.5:1 for body.
 *
 * Mantine 9 maps tokens via createTheme plus the provider's
 * cssVariablesResolver. Hexes mirror --rz-* in theme.css; keep in sync.
 */
export const rzTokens = {
  dark: {
    bg: '#14120E',
    topbar: '#181611',
    surface: '#1D1A14',
    surface2: '#27231A',
    border: '#383227',
    borderStrong: '#544C3B',
    text: '#EFE9D8',
    textMuted: '#A69E89',
    textSoft: '#C7BFAA',
    accentFinance: '#6BD8B8',
    accentFinanceFg: '#062018',
    accentHealth: '#F29A82',
    accentHealthFg: '#2A130D',
    accentTraining: '#E9B64F',
    accentTrainingFg: '#221703',
    accentGlobalBg: '#EFE9D8',
    accentGlobalFg: '#14120E',
    ok: '#5CD69A',
    chipInfoBg: '#253448',
    chipInfoFg: '#9CC4EE',
    chipOkBg: '#173A2A',
    chipOkFg: '#7BE0AC',
    chipPurpleBg: '#2E2740',
    chipPurpleFg: '#CDBEFA',
    dangerBg: '#3A1A14',
    dangerFg: '#FFB8A8',
    dangerBorder: '#653226',
    error: '#FFB8A8',
  },
  light: {
    bg: '#F4F0E6',
    topbar: '#FAF7EE',
    surface: '#FBF8F1',
    surface2: '#EAE4D5',
    border: '#D6CDBB',
    borderStrong: '#B9AE98',
    text: '#1B1812',
    textMuted: '#665F52',
    textSoft: '#454035',
    accentFinance: '#0B6B54',
    accentFinanceFg: '#FFFFFF',
    accentHealth: '#A8422C',
    accentHealthFg: '#FFFFFF',
    accentTraining: '#855505',
    accentTrainingFg: '#FFFFFF',
    accentGlobalBg: '#1B1812',
    accentGlobalFg: '#FBF8F1',
    ok: '#1B6B46',
    chipInfoBg: '#E3EBF4',
    chipInfoFg: '#254E78',
    chipOkBg: '#E0F0E5',
    chipOkFg: '#1B5E3C',
    chipPurpleBg: '#ECE4F5',
    chipPurpleFg: '#563B8A',
    dangerBg: '#F7E4DE',
    dangerFg: '#9A2C1F',
    dangerBorder: '#DBB0A5',
    error: '#9A2C1F',
  },
} as const;

/** Default Mantine primary tuple. Runtime CSS overrides bind the dynamic
 *  `--mantine-color-rz-*` roles to `--rz-accent` per scheme/domain. */
export const rzFinanceTuple = [
  '#E8F7F1',
  '#C8EFE2',
  '#9EE2CD',
  '#70D2B6',
  '#4FC3A4',
  '#2EAD8C',
  '#1B9174',
  '#12745C',
  '#0B5A47',
  '#06271F',
] as const;

export const rzHealthTuple = [
  '#FCF0EA',
  '#F7D9CC',
  '#F1BDA8',
  '#EB9E85',
  '#E48467',
  '#D86A4C',
  '#C15237',
  '#A0412C',
  '#7A3222',
  '#2B120B',
] as const;

export const rzTrainingTuple = [
  '#FCF4E0',
  '#F7E4B8',
  '#F0CF85',
  '#E8B84F',
  '#DDA42F',
  '#C98C18',
  '#AB720D',
  '#855505',
  '#5F3D04',
  '#241703',
] as const;

export const theme = createTheme({
  primaryColor: 'rz',
  // Single font definition site is the --font-sans token (theme.css).
  fontFamily: 'var(--font-sans)',
  fontFamilyMonospace: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  headings: {
    fontFamily: 'var(--font-display)',
    fontWeight: '600',
    sizes: {
      h1: { fontSize: 'clamp(1.7rem, 1.25rem + 1.4vw, 2.35rem)', fontWeight: '600', lineHeight: '1.12' },
      h2: { fontSize: '1.1rem', fontWeight: '600', lineHeight: '1.35' },
      h3: { fontSize: '1rem', fontWeight: '600', lineHeight: '1.4' },
    },
  },
  fontSizes: { xs: '0.75rem', sm: '0.8125rem', md: '0.9375rem', lg: '1.0625rem', xl: '1.25rem' },
  radius: { xs: '0.375rem', sm: '0.5rem', md: '0.625rem', lg: '0.875rem', xl: '1.125rem' },
  defaultRadius: 'md',
  colors: {
    rz: [...rzFinanceTuple],
    finance: [...rzFinanceTuple],
    health: [...rzHealthTuple],
    training: [...rzTrainingTuple],
  },
  // Respect prefers-reduced-motion (Mantine default is false).
  respectReducedMotion: true,
});

/** Maps the token roles onto Mantine's own CSS variables so Mantine
 *  components inherit the ledger palette without per-component color
 *  props. Primary roles bind to --rz-accent (see theme.css) so each
 *  domain and scheme gets its own accent. */
export function rzCssVariablesResolver() {
  const primary = {
    '--mantine-primary-color-filled': 'var(--rz-accent)',
    '--mantine-primary-color-filled-hover': 'var(--rz-accent-hover)',
    '--mantine-primary-color-light': 'var(--rz-accent-soft)',
    '--mantine-primary-color-light-hover': 'var(--rz-accent-soft-hover)',
    '--mantine-primary-color-light-color': 'var(--rz-accent)',
    '--mantine-primary-color-contrast': 'var(--rz-accent-fg)',
  };
  return {
    variables: {},
    dark: {
      ...primary,
      '--mantine-color-body': rzTokens.dark.bg,
      '--mantine-color-default': rzTokens.dark.surface,
      '--mantine-color-default-hover': rzTokens.dark.surface2,
      '--mantine-color-default-border': rzTokens.dark.border,
      '--mantine-color-default-color': rzTokens.dark.text,
      '--mantine-color-text': rzTokens.dark.text,
      '--mantine-color-dimmed': rzTokens.dark.textMuted,
      '--mantine-color-error': rzTokens.dark.error,
      '--mantine-color-placeholder': rzTokens.dark.textMuted,
      '--mantine-color-disabled': rzTokens.dark.surface2,
      '--mantine-color-disabled-color': rzTokens.dark.textMuted,
      '--mantine-color-disabled-border': rzTokens.dark.border,
    },
    light: {
      ...primary,
      '--mantine-color-body': rzTokens.light.bg,
      '--mantine-color-default': rzTokens.light.surface,
      '--mantine-color-default-hover': rzTokens.light.surface2,
      '--mantine-color-default-border': rzTokens.light.border,
      '--mantine-color-default-color': rzTokens.light.text,
      '--mantine-color-text': rzTokens.light.text,
      '--mantine-color-dimmed': rzTokens.light.textMuted,
      '--mantine-color-error': rzTokens.light.error,
      '--mantine-color-placeholder': rzTokens.light.textMuted,
      '--mantine-color-disabled': rzTokens.light.surface2,
      '--mantine-color-disabled-color': rzTokens.light.textMuted,
      '--mantine-color-disabled-border': rzTokens.light.border,
    },
  };
}
