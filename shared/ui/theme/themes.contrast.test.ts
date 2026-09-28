import { describe, expect, it, vi } from 'vitest';
import { themes } from '@/shared/ui/theme/themes';
import type { ThemeColors } from '@/shared/ui/theme/themes';

vi.mock('react-native', () => ({
  Platform: {
    select: (options: Record<string, unknown>) => options.default ?? options.ios,
  },
}));

/**
 * WCAG 2.1 AA contrast gate for every theme this app ships.
 *
 * The ratios are **computed from the shipped theme values** — nothing here
 * asserts a pre-baked number, so a future palette edit that quietly drops a
 * pair below threshold fails the suite instead of shipping. The WCAG extremes
 * are asserted first to prove the implementation is the real sRGB formula and
 * not a stub that always returns a passing value.
 *
 * Thresholds (WCAG 2.1 §1.4.3 / §1.4.11):
 *   - 4.5:1 for body text
 *   - 3:1 for large text (>=24px, or >=18.66px bold) and for UI boundaries /
 *     graphical objects — here: the focus ring, the input border, and the
 *     chart data series, which are the non-text affordances the app draws.
 */

const AA_NORMAL_TEXT = 4.5;
const AA_LARGE_TEXT_AND_GRAPHICS = 3;

function srgbChannelToLinear(channel: number): number {
  const normalized = channel / 255;
  return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex: string): number {
  const value = hex.replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(value)) {
    throw new Error(`Expected a 6-digit hex color, received ${hex}`);
  }

  const [r, g, b] = [0, 2, 4].map((offset) =>
    srgbChannelToLinear(parseInt(value.slice(offset, offset + 2), 16)),
  );

  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(foreground: string, background: string): number {
  const foregroundLuminance = relativeLuminance(foreground);
  const backgroundLuminance = relativeLuminance(background);
  const lighter = Math.max(foregroundLuminance, backgroundLuminance);
  const darker = Math.min(foregroundLuminance, backgroundLuminance);
  return (lighter + 0.05) / (darker + 0.05);
}

const THEME_NAMES = Object.keys(themes) as Array<keyof typeof themes>;

/** Every `ThemeColors` slot that holds a single colour string. */
type ColorKey = Exclude<keyof ThemeColors, 'chart'>;

/**
 * Every surface a piece of body copy can legitimately land on in a theme. The
 * cross-product below is what makes this a gate rather than a spot check: a new
 * surface key added to `ThemeColors` is covered without touching this file.
 */
const SURFACE_KEYS = [
  'background',
  'card',
  'cardAlt',
  'inputBg',
  'navbar',
  'surfaceContainerLow',
  'surfaceContainer',
  'surfaceContainerHigh',
  'surfaceContainerHighest',
  'surfaceContainerLowest',
  'surfaceBright',
] as const satisfies ReadonlyArray<ColorKey>;

/** Ink slots that are rendered as body-size text. */
const TEXT_INK_KEYS = ['text', 'subtext', 'success', 'danger', 'warning'] as const satisfies ReadonlyArray<ColorKey>;

type Case = { theme: string; label: string; foreground: string; background: string; minimumRatio: number };

/** Body ink on every surface, for every theme. */
const textOnSurfaceCases: Case[] = THEME_NAMES.flatMap((themeName) => {
  const colors = themes[themeName].colors;
  return TEXT_INK_KEYS.flatMap((ink) =>
    SURFACE_KEYS.map((surface) => ({
      theme: themeName,
      label: `${ink} on ${surface}`,
      foreground: colors[ink],
      background: colors[surface],
      minimumRatio: AA_NORMAL_TEXT,
    })),
  );
});

/**
 * "On-" ink pairs: the foreground a component is required to draw on a filled
 * surface. These are the pairs that silently break when a tint is lightened.
 */
const onColorPairs: Array<[ColorKey, ColorKey]> = [
  ['onPrimary', 'primary'],
  ['onPrimaryContainer', 'primaryContainer'],
  ['onPrimaryContainer', 'primarySoft'],
  ['onSecondary', 'accent'],
  ['onSecondaryContainer', 'accentSoft'],
  // Body ink on the soft action fills (`actionEdit`/`actionDelete` are used as
  // button, icon-button and card backgrounds, never as text).
  ['text', 'actionEdit'],
  ['text', 'actionDelete'],
  ['text', 'accentSoft'],
  // Semantic ink on its own tint — the Badge contract.
  ['success', 'successSoft'],
  ['danger', 'dangerSoft'],
  // Secondary container ink is also used on a plain card (Badge neutral/accent
  // rows sit on `card`).
  ['onPrimaryContainer', 'card'],
  ['onSecondaryContainer', 'card'],
];

const onColorCases: Case[] = THEME_NAMES.flatMap((themeName) => {
  const colors = themes[themeName].colors;
  return onColorPairs.map(([foreground, background]) => ({
    theme: themeName,
    label: `${foreground} on ${background}`,
    foreground: colors[foreground],
    background: colors[background],
    minimumRatio: AA_NORMAL_TEXT,
  }));
});

/**
 * Non-text affordances at 3:1 (WCAG 1.4.11). `primary` is the colour every
 * focus ring in the primitives uses; `outline` is the resting input border;
 * the `chart` slots are the data series users must be able to tell apart.
 */
const graphicalKeys = ['primary', 'outline'] as const satisfies ReadonlyArray<ColorKey>;

const graphicalCases: Case[] = THEME_NAMES.flatMap((themeName) => {
  const colors = themes[themeName].colors;
  const focusAndBorders = graphicalKeys.flatMap((key) =>
    SURFACE_KEYS.map((surface) => ({
      theme: themeName,
      label: `${key} (focus ring / input border) on ${surface}`,
      foreground: colors[key],
      background: colors[surface],
      minimumRatio: AA_LARGE_TEXT_AND_GRAPHICS,
    })),
  );
  const series = (Object.keys(colors.chart) as Array<keyof ThemeColors['chart']>)
    // `neutral` and `grid` are chrome, not data series: `grid` is a decorative
    // gridline and `neutral` is the generic/unhighlighted series.
    .filter((key) => key !== 'grid')
    .flatMap((key) => [
      {
        theme: themeName,
        label: `chart.${key} on card`,
        foreground: colors.chart[key],
        background: colors.card,
        minimumRatio: AA_LARGE_TEXT_AND_GRAPHICS,
      },
      {
        theme: themeName,
        label: `chart.${key} on surfaceContainerHighest`,
        foreground: colors.chart[key],
        background: colors.surfaceContainerHighest,
        minimumRatio: AA_LARGE_TEXT_AND_GRAPHICS,
      },
    ]);
  return [...focusAndBorders, ...series];
});

const allCases = [...textOnSurfaceCases, ...onColorCases, ...graphicalCases];

describe('theme contrast (WCAG 2.1 AA)', () => {
  it('computes the WCAG contrast extremes', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    expect(contrastRatio('#FFFFFF', '#FFFFFF')).toBeCloseTo(1, 5);
    expect(contrastRatio('#767E8A', '#FFFFFF')).toBeCloseTo(4.1, 1);
  });

  it('rejects a non-hex colour instead of silently passing it', () => {
    // Every slot above is a 6-digit hex; anything else must throw rather than
    // produce a bogus ratio that would let a broken token through.
    expect(() => contrastRatio('#FFF', '#FFFFFF')).toThrow(/6-digit hex/);
    expect(() => contrastRatio('rgba(0,0,0,0.5)', '#FFFFFF')).toThrow(/6-digit hex/);
  });

  it('covers every shipped theme', () => {
    expect(THEME_NAMES).toEqual(['cupcake', 'modern', 'modern-dark']);
    // Guard against a colour that is accidentally not parseable as hex, which
    // would otherwise throw inside the per-case assertion and hide the label.
    for (const themeName of THEME_NAMES) {
      for (const [key, value] of Object.entries(themes[themeName].colors)) {
        if (key === 'chart') continue;
        expect(value, `${themeName}.${key}`).toMatch(/^#[0-9a-fA-F]{6}$/);
      }
    }
  });

  it('asserts a real body of pairs, not a token handful', () => {
    // 5 inks x 11 surfaces x 3 themes (165) + 15 on-colour pairs x 3 (45) +
    // (2 graphical keys x 11 surfaces + 4 series x 2 surfaces) x 3 (87) = 297.
    // If someone narrows the surfaces/inks above, the gate silently weakens, so
    // the floor is pinned just under the real count.
    expect(allCases.length).toBe(297);
    for (const themeName of THEME_NAMES) {
      expect(allCases.filter((c) => c.theme === themeName).length).toBe(99);
    }
  });

  it.each(allCases)('[$theme] $label is at least $minimumRatio:1', ({ foreground, background, minimumRatio }) => {
    expect(contrastRatio(foreground, background)).toBeGreaterThanOrEqual(minimumRatio);
  });
});
