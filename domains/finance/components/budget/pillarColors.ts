// ── Pillar colors ──────────────────────────────────────────────────────────
//
// Canonical color per pillar. Shared by the bubbles view, the
// pillar list view, the year grid view, and any future pillar-
// scoped component. Previously this constant was duplicated in
// 4 places (PillarRowItem, PillarCardsView, PillarBubbleView,
// BubbleCanvas) — the year grid introduces one more consumer,
// so the extraction is worth it now.
//
// The colors are also the ones the OverviewScreen uses in the
// `pillar_income` / `pillar_savings` etc. tokens. Don't change
// without checking the i18n theme tokens match.

export type Pillar = 'income' | 'expense' | 'savings' | 'investment';

export const PILLAR_COLORS: Record<Pillar, string> = {
  income: '#22C55E',
  expense: '#EF4444',
  savings: '#3B82F6',
  investment: '#F59E0B',
};

/**
 * Canonical pillar order. Used by the year grid to render
 * sections in this order: income → expense → savings →
 * investment. Matches `FINANCE_PILLARS` on the server
 * (`convex/finance/validators.ts`).
 */
export const PILLAR_ORDER: Pillar[] = [
  'income',
  'expense',
  'savings',
  'investment',
];
