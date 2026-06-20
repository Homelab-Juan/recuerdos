import { useWindowDimensions } from 'react-native';
import { SCALING_CONSTANTS } from '../utils/scaling';

/**
 * Returns viewport dimensions and layout flags for adaptive rendering.
 */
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
