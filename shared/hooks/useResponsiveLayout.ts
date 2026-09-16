import { useWindowDimensions } from 'react-native';
import { SCALING_CONSTANTS, isWideLayoutWidth, WIDE_LAYOUT_BREAKPOINT } from '../utils/scaling';

export { isWideLayoutWidth, WIDE_LAYOUT_BREAKPOINT };

/**
 * True when the viewport deserves the desktop dashboard rendition.
 * Screens combine it with `useResponsiveLayout().singleColumn` so large-font
 * accessibility mode keeps the full stacked content instead of the summary:
 * `isDesktop = wide && !singleColumn`, `isSummary = !wide && !singleColumn`.
 */
export function useWideLayout(): boolean {
  const { width } = useWindowDimensions();
  return isWideLayoutWidth(width);
}
export function useResponsiveLayout() {
  const { width, height, fontScale } = useWindowDimensions();

  const compact = width < SCALING_CONSTANTS.NARROW_WIDTH || fontScale > SCALING_CONSTANTS.ACCESSIBILITY_FONT_SCALE;
  const singleColumn = compact;
  const accessibilityMode = fontScale > SCALING_CONSTANTS.EXTREME_FONT_SCALE;

  return {
    width,
    height,
    fontScale,
    compact,
    singleColumn,
    accessibilityMode,
  };
}
