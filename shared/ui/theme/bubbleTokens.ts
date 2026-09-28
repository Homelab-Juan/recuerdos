// ── Bubble palette (theme-keyed) ─────────────────────────────────────────────
//
// Canvas chrome for the budget bubble view (`BubbleCanvas`, `bubbleData`,
// `layout`, `Bubble`). Each theme owns one palette; components select it via
// `themes[themeName].bubble`, pure helpers take it as an optional trailing
// argument defaulting to the cupcake palette (so unit tests exercise the
// long-standing cupcake rendering unchanged).
//
// `pillarColors` (`domains/finance/components/budget/pillarColors.ts`) is
// deliberately NOT here: those four hexes are user-content data colors,
// stable across themes by design (the documented data-color carve-out).
//
// Cupcake values are byte-for-byte the literals the canvas rendered before
// tokenization — including the near-duplicate savings pair (`savings`
// `#9b8bc4` for pinned slots/pseudo-nodes vs `savingsWealth` `#9b6fc4` for
// wealth-drill rows). Kept distinct on purpose: unifying them would change
// rendered pixels on cupcake.
// Modern values derive from `M.*` (`modernTokens.ts`) and were re-derived when
// the `modern` palette moved to the cobalt/neutral ramp; they are principled
// first values, not visually walked ones.

export type BubblePalette = {
  /** Ingresos center + generic uncolored-node fallback. */
  rootCenter: string;
  /** Savings pinned slot + savings pseudo-nodes. */
  savings: string;
  /** Wealth-drill savings rows + wealth center fallback. */
  savingsWealth: string;
  /** Investment pinned slot + wealth-drill investment rows. */
  investment: string;
  /** Overflow ("+N más") and collapse ("‹ menos") bubbles. */
  overflow: string;
  /** Fallback for categories with no stored color. */
  fallback: string;
  /** Label ink on light fills. */
  ink: string;
  /** Label ink on dark fills / flat bubbles. */
  inkInverse: string;
};

export const cupcakeBubble: BubblePalette = {
  rootCenter: '#7c9070',
  savings: '#9b8bc4',
  savingsWealth: '#9b6fc4',
  investment: '#d9a441',
  overflow: '#bdb6a4',
  fallback: '#a89c89',
  ink: '#3a3631',
  inkInverse: '#FFFFFF',
};

export const modernBubble: BubblePalette = {
  rootCenter: '#2B4FC7',
  savings: '#1D6FC0',
  savingsWealth: '#0E7490',
  investment: '#8A5A00',
  overflow: '#E9EDF3',
  fallback: '#767E8A',
  ink: '#FFFFFF',
  inkInverse: '#14171C',
};
