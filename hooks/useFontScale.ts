import { useWindowDimensions } from 'react-native';

/**
 * Returns the current reactive system font scale.
 */
export function useFontScale(): number {
  return useWindowDimensions().fontScale;
}
