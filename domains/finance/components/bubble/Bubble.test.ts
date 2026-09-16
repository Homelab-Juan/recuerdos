/// <reference types="vite/client" />

import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';

// ─── Source-contract tests ─────────────────────────────────────────────────
//
// Regression guard for the web "labels hidden behind wave fill" bug.
//
// Root cause (fixed): `Bubble.tsx` used to render the wave fill
// `<View>` and the label `<Svg>` as sibling elements. On web
// (react-native-web), the absolutely-positioned waveWrap `View`
// created a stacking context that painted over the sibling
// label `<svg>`, hiding the text. Native was fine because the
// compositing model differs.
//
// Fix: the bubble outline `Circle` and the three label `SvgText`
// elements are now rendered as `children` of `<WaveFill>`, which
// paints everything inside a single `<svg>`. There is no
// `div`/`svg` sibling to fight over z-order.
//
// These tests assert the source structure that makes the fix hold
// — a sibling `<Svg>` to the waveWrap `View` would re-introduce
// the bug.

const BUBBLE_FILE = path.resolve(__dirname, 'Bubble.tsx');
const WAVE_FILL_FILE = path.resolve(__dirname, 'WaveFill.tsx');

describe('Bubble — web label visibility (source contract)', () => {
  it('exports the Bubble component and re-exports types from the same module', () => {
    const src = fs.readFileSync(BUBBLE_FILE, 'utf-8');
    expect(src).toMatch(/export function Bubble\(/);
  });

  it('imports Svg + Circle + Text from react-native-svg (labels still SVG-rendered)', () => {
    const src = fs.readFileSync(BUBBLE_FILE, 'utf-8');
    expect(src).toMatch(
      /import Svg,\s*\{\s*Circle,\s*Text as SvgText\s*\}\s*from 'react-native-svg'/,
    );
  });

  it('does NOT render a standalone label <Svg> as a sibling of the WaveFill View', () => {
    // The bug shape was: <View ...><WaveFill/></View> followed by
    // a sibling <Svg> with the labels. The fix moves the labels
    // inside WaveFill's <svg> as children. We assert the source
    // structure that holds the fix:
    //   1. `bubbleContent` exists and is shared.
    //   2. In the showWave branch, the labels are passed as
    //      children of <WaveFill> (so they live inside WaveFill's
    //      <svg>, not as a sibling <Svg>).
    //   3. In the flat branch, the labels are a child of a
    //      standalone <Svg> (no waveWrap View is mounted there, so
    //      no div/svg stacking fight).
    const src = fs.readFileSync(BUBBLE_FILE, 'utf-8');

    // (1) The shared fragment is defined once.
    expect(src).toMatch(/const bubbleContent = \(/);

    // (2) The showWave branch passes the fragment to WaveFill.
    //    Anchor on the ternary with parens (unique to the return
    //    statement — the inline `showWave ? 'transparent' :` uses
    //    a string, not a paren).
    const fullTernary = src.match(
      /\{showWave \? \(([\s\S]*?)\)\s*:\s*\(([\s\S]*?)\)\s*\}/,
    );
    expect(fullTernary, 'showWave ternary not found').toBeTruthy();

    // (2) The showWave branch passes the fragment to WaveFill.
    const showWaveBranchContent = fullTernary![1];
    expect(showWaveBranchContent).toMatch(/<WaveFill[\s\S]*?\{bubbleContent\}[\s\S]*?<\/WaveFill>/);
    // The showWave branch must NOT close with </Svg> — that
    // would mean the labels are back in a sibling <Svg>.
    expect(showWaveBranchContent).not.toMatch(/<\/Svg>/);

    // (3) The flat branch passes the fragment to a standalone Svg.
    const flatBranchContent = fullTernary![2];
    expect(flatBranchContent).toMatch(/<Svg[\s\S]*?\{bubbleContent\}[\s\S]*?<\/Svg>/);
  });

  it('keeps the flat (no-wave) branch rendering a self-contained <Svg>', () => {
    // Flat bubbles (overflow/collapse) don't mount WaveFill, so
    // they must render a standalone <Svg> with the labels. This
    // guards the regression where someone removes the non-wave
    // branch entirely.
    const src = fs.readFileSync(BUBBLE_FILE, 'utf-8');
    expect(src).toMatch(
      /\)\s*:\s*\(\s*<Svg[^>]*width=\{r \* 2\} height=\{r \* 2\}[^>]*>/,
    );
  });

  it('exposes the bubble graphic with a programmatic text alternative', () => {
    const src = fs.readFileSync(BUBBLE_FILE, 'utf-8');
    expect(src).toContain('const bubbleA11yLabel =');
    expect(src).toMatch(/role="img"[\s\S]*?aria-label=\{bubbleA11yLabel\}/);
  });
});

describe('Bubble — no-budget overflow ratio (source contract)', () => {
  // Regression guard: a category with no budget (P=0) but with expense
  // transactions (R≠0) must render the overflow layer (ratio > 1).
  // Income categories must NOT trigger this treatment.
  //
  // These tests assert the source structure that implements the rule.
  // The constant and the conditional are tested separately from the
  // WaveFill rendering to keep the diagnostic clear when they break.

  it('defines NO_BUDGET_OVERFLOW_RATIO = 2 (forces full fill + overflow)', () => {
    const src = fs.readFileSync(BUBBLE_FILE, 'utf-8');
    expect(src).toMatch(/const NO_BUDGET_OVERFLOW_RATIO = 2;/);
  });

  it('computes normal ratio (|R|/|P|) when P !== 0', () => {
    const src = fs.readFileSync(BUBBLE_FILE, 'utf-8');
    expect(src).toMatch(
      /const ratio = node\.P !== 0\s*\? Math\.abs\(node\.R\) \/ Math\.abs\(node\.P\)/,
    );
  });

  it('falls back to NO_BUDGET_OVERFLOW_RATIO for expense categories with P=0, R≠0', () => {
    const src = fs.readFileSync(BUBBLE_FILE, 'utf-8');
    expect(src).toMatch(
      /: \(node\.pillar === 'expense' && node\.R !== 0\)\s*\? NO_BUDGET_OVERFLOW_RATIO/,
    );
  });

  it('falls back to 0 for income categories or categories with no activity (P=0, R=0)', () => {
    const src = fs.readFileSync(BUBBLE_FILE, 'utf-8');
    expect(src).toMatch(
      /: \(node\.pillar === 'expense' && node\.R !== 0\)\s*\? NO_BUDGET_OVERFLOW_RATIO\s*: 0/,
    );
  });
});

describe('Bubble — wave-contrast text color (source contract)', () => {
  const src = fs.readFileSync(BUBBLE_FILE, 'utf-8');

  it('imports getContrastTextColor from shared colorUtils', () => {
    expect(src).toMatch(
      /import \{ getContrastTextColor \} from '@\/shared\/utils\/colorUtils';/,
    );
  });

  it('defaults label ink to the cupcake bubble palette (theme-keyed, R2)', () => {
    expect(src).toMatch(
      /import \{ cupcakeBubble \} from '@\/shared\/ui\/theme\/bubbleTokens';/,
    );
    expect(src).toMatch(/const inkColor = ink \?\? cupcakeBubble\.ink;/);
    expect(src).toMatch(/const inkInverseColor = inkInverse \?\? cupcakeBubble\.inkInverse;/);
  });

  it('computes waveY as the waterline in SVG coordinates', () => {
    expect(src).toMatch(
      /const waveY = r \* 2 \* \(1 - Math\.min\(Math\.max\(ratio, 0\), 1\)\);/,
    );
  });

  it('computes dominantBg from colorDeep (overflow) or node.color', () => {
    expect(src).toMatch(
      /const dominantBg = ratio >= 1 \? colorDeep : node\.color;/,
    );
  });

  it('defines nameColor per-element with waveY threshold', () => {
    expect(src).toMatch(
      /const nameColor = isFlat \? inkInverseColor : \(\(showLabels \? r - 12 : r\) >= waveY \? waveContrastFill : textColor\);/,
    );
  });

  it('defines line1Color per-element with waveY threshold', () => {
    expect(src).toMatch(
      /const line1Color = isFlat \? inkInverseColor : \(r \+ 1 >= waveY \? waveContrastFill : textColor\);/,
    );
  });

  it('defines line2Color per-element with waveY threshold (center = r+14, peer = r+13)', () => {
    expect(src).toMatch(
      /const line2Color = isFlat \? inkInverseColor : \(\(isCenter \? r \+ 14 : r \+ 13\) >= waveY \? waveContrastFill : textColor\);/,
    );
  });

  it('uses nameColor for the name SvgText fill', () => {
    expect(src).toMatch(/fill=\{nameColor\}\s*>\s*\{displayName\.length > 12/);
  });

  it('uses line1Color for the P SvgText fill', () => {
    const peerMatch = src.match(
      /\{showLabels && !isCenter \? \([\s\S]*?fill=\{line1Color\}[\s\S]*?\{`\$\{pLabel\}: \$\{formatFinanceAmount\(node\.P\)\}`/,
    );
    expect(peerMatch).toBeTruthy();
    const centerMatch = src.match(
      /\{showLabels && isCenter \? \([\s\S]*?fill=\{line1Color\}[\s\S]*?\{`\$\{pLabel\}: \$\{formatFinanceAmount\(node\.P\)\}`/,
    );
    expect(centerMatch).toBeTruthy();
  });

  it('uses line2Color for the R SvgText fill', () => {
    expect(src).toMatch(/y=\{r \+ 13\}[\s\S]*?fill=\{line2Color\}/);
    expect(src).toMatch(/y=\{r \+ 14\}[\s\S]*?fill=\{line2Color\}/);
  });
});

describe('WaveFill — accepts children for label rendering (source contract)', () => {
  it('declares an optional children prop on WaveFillProps', () => {
    const src = fs.readFileSync(WAVE_FILL_FILE, 'utf-8');
    expect(src).toMatch(/export type WaveFillProps\s*=\s*\{[\s\S]*?children\?:\s*ReactNode/);
  });

  it('destructures children from the WaveFill function args', () => {
    const src = fs.readFileSync(WAVE_FILL_FILE, 'utf-8');
    expect(src).toMatch(
      /export function WaveFill\(\{[\s\S]*?children,?\s*\}:\s*WaveFillProps\)/,
    );
  });

  it('renders children inside the outer <Svg>, after the clipped wave group', () => {
    // The labels must be inside the same <svg> as the wave paths
    // — that's what prevents the web div/svg stacking issue. The
    // {children} slot must appear AFTER the </G> that wraps the
    // AnimatedPath elements and BEFORE the </Svg>.
    const src = fs.readFileSync(WAVE_FILL_FILE, 'utf-8');
    const closingG = src.indexOf('</G>');
    const childrenSlot = src.indexOf('{children}');
    const closingSvg = src.lastIndexOf('</Svg>');
    expect(closingG).toBeGreaterThan(-1);
    expect(childrenSlot).toBeGreaterThan(closingG);
    expect(closingSvg).toBeGreaterThan(childrenSlot);
  });
});
