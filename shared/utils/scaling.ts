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
 * Calculates a scaled dimension (width/height) based on the current font scale,
 * applying the dampening factor and clamping to a minimum of 1.0 to prevent
 * elements from shrinking below their default sizes.
 */
export function getScaledDimension(baseDimension: number, fontScale: number): number {
  const scaleMultiplier = Math.max(1.0, fontScale * SCALING_CONSTANTS.CARD_DAMPENING_FACTOR);
  return Math.round(baseDimension * scaleMultiplier);
}
