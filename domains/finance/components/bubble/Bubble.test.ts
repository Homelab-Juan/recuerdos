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
    const showWaveBranch = src.match(
      /\{showWave \? \(([\s\S]*?)\)\s*:\s*\(/,
    );
    expect(showWaveBranch, 'showWave ternary not found').toBeTruthy();
    expect(showWaveBranch![1]).toMatch(/<WaveFill[\s\S]*?\{bubbleContent\}[\s\S]*?<\/WaveFill>/);
    // The showWave branch must NOT close with </Svg> — that
    // would mean the labels are back in a sibling <Svg>.
    expect(showWaveBranch![1]).not.toMatch(/<\/Svg>/);

    // (3) The flat branch passes the fragment to a standalone Svg.
    const flatBranch = src.match(
      /\)\s*:\s*\(([\s\S]*?)\)\}/,
    );
    expect(flatBranch, 'flat ternary branch not found').toBeTruthy();
    expect(flatBranch![1]).toMatch(/<Svg[\s\S]*?\{bubbleContent\}[\s\S]*?<\/Svg>/);
  });

  it('keeps the flat (no-wave) branch rendering a self-contained <Svg>', () => {
    // Flat bubbles (overflow/collapse) don't mount WaveFill, so
    // they must render a standalone <Svg> with the labels. This
    // guards the regression where someone removes the non-wave
    // branch entirely.
    const src = fs.readFileSync(BUBBLE_FILE, 'utf-8');
    expect(src).toMatch(
      /\)\s*:\s*\(\s*<Svg width=\{r \* 2\} height=\{r \* 2\}>/,
    );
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
