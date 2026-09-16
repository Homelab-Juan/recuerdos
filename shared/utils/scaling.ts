/**
 * Breakpoints for viewport widths and accessibility scale thresholds.
 */
export const SCALING_CONSTANTS = {
  /**
   * Viewport width below which screens are considered narrow.
   */
  NARROW_WIDTH: 380,

  /**
   * Font scale boundary corresponding to iOS AX1 Dynamic Type threshold.
   */
  ACCESSIBILITY_FONT_SCALE: 1.3,

  /**
   * Font scale boundary corresponding to extreme accessibility settings.
   */
  EXTREME_FONT_SCALE: 1.5,

  /**
   * Dampening factor used to scale card dimensions proportional
   * to the font scale without blowing up the layout.
   */
  CARD_DAMPENING_FACTOR: 0.95,
};

/**
 * Viewport width at or above which dashboard screens (`/`, `/finance`,
 * `/finance/wealth`, `/finance/recurrentes`) render their full desktop
 * rendition (multi-column detail). Below it they render the DA2 mobile
 * summary with drill-in (FULL_UI_AUDIT_FINDINGS.md §6.1 option DA2,
 * UI_DATA_BOUNDARY_AND_RESPONSIVE_PROPOSAL.md §6.1–§6.5).
 *
 * Distinct from `NARROW_WIDTH` (380): that flag drives single-column
 * stacking for narrow phones and large fonts, while this one separates the
 * 390px mobile rendition from the 1280px desktop rendition.
 */
export const WIDE_LAYOUT_BREAKPOINT = 768;

/**
 * Pure predicate behind `useWideLayout` — unit-tested directly.
 */
export function isWideLayoutWidth(width: number): boolean {
  return width >= WIDE_LAYOUT_BREAKPOINT;
}

/**
 * Calculates a scaled dimension (width/height) based on the current font scale,
 * applying the dampening factor and clamping to a minimum of 1.0 to prevent
 * elements from shrinking below their default sizes.
 */
export function getScaledDimension(baseDimension: number, fontScale: number): number {
  const scaleMultiplier = Math.max(1.0, fontScale * SCALING_CONSTANTS.CARD_DAMPENING_FACTOR);
  return Math.round(baseDimension * scaleMultiplier);
}
