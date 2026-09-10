import { useFocusEffect } from 'expo-router';
import React, { useCallback } from 'react';
import { AccessibilityInfo, findNodeHandle, Platform } from 'react-native';

/**
 * Moves focus to the given container whenever its screen gains focus.
 *
 * Web: focuses the DOM node (the target needs `tabIndex={-1}`).
 * Native: asks the platform to move accessibility focus where supported.
 */
export function useFocusOnRouteChange(ref: React.RefObject<any>) {
  useFocusEffect(
    useCallback(() => {
      const node = ref.current;
      if (!node) return;

      if (Platform.OS === 'web') {
        const element = node as unknown as HTMLElement;
        if (typeof element.focus === 'function') {
          element.focus({ preventScroll: true });
        }
        return;
      }

      const tag = findNodeHandle(node);
      if (tag != null && typeof AccessibilityInfo.setAccessibilityFocus === 'function') {
        AccessibilityInfo.setAccessibilityFocus(tag);
      }
    }, [ref]),
  );
}
