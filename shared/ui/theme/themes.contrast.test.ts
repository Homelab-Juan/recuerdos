import { describe, expect, it, vi } from 'vitest';
import { themes } from '@/shared/ui/theme/themes';

vi.mock('react-native', () => ({
  Platform: {
    select: (options: Record<string, unknown>) => options.default ?? options.ios,
  },
}));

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

const { cupcake, modern, 'modern-dark': modernDark } = themes;

type ContrastCase = {
  name: string;
  foreground: string;
  background: string;
  minimumRatio: number;
};

const cases: ContrastCase[] = [
  {
    name: 'cupcake subtext on card',
    foreground: cupcake.colors.subtext,
    background: cupcake.colors.card,
    minimumRatio: AA_NORMAL_TEXT,
  },
  {
    name: 'cupcake subtext on background',
    foreground: cupcake.colors.subtext,
    background: cupcake.colors.background,
    minimumRatio: AA_NORMAL_TEXT,
  },
  {
    name: 'cupcake success on card',
    foreground: cupcake.colors.success,
    background: cupcake.colors.card,
    minimumRatio: AA_NORMAL_TEXT,
  },
  {
    name: 'cupcake success on background',
    foreground: cupcake.colors.success,
    background: cupcake.colors.background,
    minimumRatio: AA_NORMAL_TEXT,
  },
  {
    name: 'cupcake primary (active badge) on card',
    foreground: cupcake.colors.primary,
    background: cupcake.colors.card,
    minimumRatio: AA_NORMAL_TEXT,
  },
  {
    name: 'cupcake primary (active badge) on background',
    foreground: cupcake.colors.primary,
    background: cupcake.colors.background,
    minimumRatio: AA_NORMAL_TEXT,
  },
  {
    name: 'cupcake danger on card',
    foreground: cupcake.colors.danger,
    background: cupcake.colors.card,
    minimumRatio: AA_NORMAL_TEXT,
  },
  {
    name: 'cupcake danger on background',
    foreground: cupcake.colors.danger,
    background: cupcake.colors.background,
    minimumRatio: AA_NORMAL_TEXT,
  },
  {
    name: 'cupcake danger on cardAlt',
    foreground: cupcake.colors.danger,
    background: cupcake.colors.cardAlt!,
    minimumRatio: AA_NORMAL_TEXT,
  },
  {
    name: 'modern subtext on card',
    foreground: modern.colors.subtext,
    background: modern.colors.card,
    minimumRatio: AA_NORMAL_TEXT,
  },
  {
    name: 'modern subtext on background',
    foreground: modern.colors.subtext,
    background: modern.colors.background,
    minimumRatio: AA_NORMAL_TEXT,
  },
  {
    name: 'modern subtext on cardAlt',
    foreground: modern.colors.subtext,
    background: modern.colors.cardAlt!,
    minimumRatio: AA_NORMAL_TEXT,
  },
  {
    name: 'cupcake warning on card',
    foreground: cupcake.colors.warning,
    background: cupcake.colors.card,
    minimumRatio: AA_NORMAL_TEXT,
  },
  {
    name: 'cupcake warning on background',
    foreground: cupcake.colors.warning,
    background: cupcake.colors.background,
    minimumRatio: AA_NORMAL_TEXT,
  },
  {
    name: 'modern warning on card',
    foreground: modern.colors.warning,
    background: modern.colors.card,
    minimumRatio: AA_NORMAL_TEXT,
  },
  {
    name: 'cupcake onPrimary on primary',
    foreground: cupcake.colors.onPrimary,
    background: cupcake.colors.primary,
    minimumRatio: AA_NORMAL_TEXT,
  },
  {
    name: 'modern onPrimary on primary',
    foreground: modern.colors.onPrimary,
    background: modern.colors.primary,
    minimumRatio: AA_NORMAL_TEXT,
  },
  {
    name: 'cupcake primary active theme bar on accentSoft',
    foreground: cupcake.colors.primary,
    background: cupcake.colors.accentSoft,
    minimumRatio: AA_LARGE_TEXT_AND_GRAPHICS,
  },
  {
    name: 'modern-dark subtext on card',
    foreground: modernDark.colors.subtext,
    background: modernDark.colors.card,
    minimumRatio: AA_NORMAL_TEXT,
  },
  {
    name: 'modern-dark subtext on background',
    foreground: modernDark.colors.subtext,
    background: modernDark.colors.background,
    minimumRatio: AA_NORMAL_TEXT,
  },
  {
    name: 'modern-dark subtext on cardAlt',
    foreground: modernDark.colors.subtext,
    background: modernDark.colors.cardAlt,
    minimumRatio: AA_NORMAL_TEXT,
  },
  {
    name: 'modern-dark text on card',
    foreground: modernDark.colors.text,
    background: modernDark.colors.card,
    minimumRatio: AA_NORMAL_TEXT,
  },
  {
    name: 'modern-dark text on background',
    foreground: modernDark.colors.text,
    background: modernDark.colors.background,
    minimumRatio: AA_NORMAL_TEXT,
  },
  {
    name: 'modern-dark warning on card',
    foreground: modernDark.colors.warning,
    background: modernDark.colors.card,
    minimumRatio: AA_NORMAL_TEXT,
  },
  {
    name: 'modern-dark warning on background',
    foreground: modernDark.colors.warning,
    background: modernDark.colors.background,
    minimumRatio: AA_NORMAL_TEXT,
  },
  {
    name: 'modern-dark success on card',
    foreground: modernDark.colors.success,
    background: modernDark.colors.card,
    minimumRatio: AA_NORMAL_TEXT,
  },
  {
    name: 'modern-dark danger on card',
    foreground: modernDark.colors.danger,
    background: modernDark.colors.card,
    minimumRatio: AA_NORMAL_TEXT,
  },
  {
    name: 'modern-dark onPrimary on primary',
    foreground: modernDark.colors.onPrimary,
    background: modernDark.colors.primary,
    minimumRatio: AA_NORMAL_TEXT,
  },
  {
    name: 'modern-dark onPrimaryContainer on primaryContainer',
    foreground: modernDark.colors.onPrimaryContainer,
    background: modernDark.colors.primaryContainer,
    minimumRatio: AA_NORMAL_TEXT,
  },
  {
    name: 'modern-dark onSecondaryContainer on accentSoft',
    foreground: modernDark.colors.onSecondaryContainer,
    background: modernDark.colors.accentSoft,
    minimumRatio: AA_NORMAL_TEXT,
  },
  {
    name: 'modern-dark primary active theme bar on accentSoft',
    foreground: modernDark.colors.primary,
    background: modernDark.colors.accentSoft,
    minimumRatio: AA_LARGE_TEXT_AND_GRAPHICS,
  },
];

describe('theme contrast (WCAG AA)', () => {
  it('computes the WCAG contrast extremes', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    expect(contrastRatio('#FFFFFF', '#FFFFFF')).toBeCloseTo(1, 5);
  });

  it.each(cases)('$name is at least $minimumRatio:1', ({ foreground, background, minimumRatio }) => {
    expect(contrastRatio(foreground, background)).toBeGreaterThanOrEqual(minimumRatio);
  });
});
