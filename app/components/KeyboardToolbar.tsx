/**
 * KeyboardToolbar
 *
 * A platform-native-style input accessory bar that floats directly above the
 * on-screen keyboard whenever it is visible.
 *
 * Usage:
 *   1. Place <KeyboardToolbarProvider> near the root (e.g. _layout.tsx) and
 *      render <KeyboardToolbar /> inside it (once, globally).
 *   2. In any screen, call `useKeyboardAction(label, handler)` to override the
 *      button label and action while that component is mounted.  The context
 *      resets to the default ("Hecho" / Keyboard.dismiss) automatically on
 *      unmount.
 *
 * Layout: the toolbar is `position: 'absolute'` and floats directly above the
 * keyboard's top edge.  Parent screens don't need to track any keyboard state.
 */

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Animated,
  Keyboard,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

// ─── Context ──────────────────────────────────────────────────────────────────

type KeyboardToolbarAction = {
  label: string;
  onPress: () => void;
};

type KeyboardToolbarContextValue = {
  action: KeyboardToolbarAction;
  setAction: (label: string, onPress: () => void) => void;
  resetAction: () => void;
};

const DEFAULT_ACTION: KeyboardToolbarAction = {
  label: 'Hecho',
  onPress: () => Keyboard.dismiss(),
};

const KeyboardToolbarContext = createContext<KeyboardToolbarContextValue>({
  action: DEFAULT_ACTION,
  setAction: () => {},
  resetAction: () => {},
});

/**
 * Wrap the app root (or navigator) with this provider once.
 * <KeyboardToolbar /> must be rendered inside it.
 */
export function KeyboardToolbarProvider({ children }: { children: React.ReactNode }) {
  const [action, setActionState] = useState<KeyboardToolbarAction>(DEFAULT_ACTION);

  const setAction = useCallback((label: string, onPress: () => void) => {
    setActionState({ label, onPress });
  }, []);

  const resetAction = useCallback(() => {
    setActionState(DEFAULT_ACTION);
  }, []);

  const value = useMemo(
    () => ({ action, setAction, resetAction }),
    [action, setAction, resetAction],
  );

  return (
    <KeyboardToolbarContext.Provider value={value}>
      {children}
    </KeyboardToolbarContext.Provider>
  );
}

/**
 * Call inside any screen/component to register a custom toolbar button while
 * that component is mounted.  Reverts to the default on unmount.
 *
 * @example
 *   useKeyboardAction('Guardar', () => { commit(); Keyboard.dismiss(); });
 */
export function useKeyboardAction(label: string, onPress: () => void) {
  const { setAction, resetAction } = useContext(KeyboardToolbarContext);

  // Use refs so the effect doesn't re-fire on every render — only when the
  // stable identity of label/onPress actually changes.
  const onPressRef = useRef(onPress);
  const labelRef = useRef(label);
  useEffect(() => { onPressRef.current = onPress; }, [onPress]);
  useEffect(() => { labelRef.current = label; }, [label]);

  useEffect(() => {
    setAction(labelRef.current, () => onPressRef.current());
    return () => resetAction();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

export function KeyboardToolbar() {
  const { action } = useContext(KeyboardToolbarContext);
  const [screenY, setScreenY] = useState<number | null>(null);
  const progress = useRef(new Animated.Value(0)).current;
  const { height: windowHeight } = useWindowDimensions();
  // bottomInset only needed on Android where we use bottom-based positioning
  const { bottom: bottomInset } = useSafeAreaInsets();

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';

    const showSub = Keyboard.addListener(showEvent, (e) => {
      setScreenY(e.endCoordinates.screenY);
      Animated.timing(progress, {
        toValue: 1,
        duration: Platform.OS === 'ios' ? (e.duration ?? 250) : 180,
        useNativeDriver: true,
      }).start();
    });

    const hideSub = Keyboard.addListener(hideEvent, (e) => {
      Animated.timing(progress, {
        toValue: 0,
        duration: Platform.OS === 'ios' ? (e.duration ?? 250) : 180,
        useNativeDriver: true,
      }).start(() => setScreenY(null));
    });

    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, [progress]);

  // Don't render at all when the keyboard is fully hidden.
  if (screenY === null) return null;

  const opacity = progress.interpolate({
    inputRange: [0, 0.4, 1],
    outputRange: [0, 0.85, 1],
  });

  return (
    <Animated.View
      style={[
        styles.container,
        Platform.OS === 'ios'
          ? { top: screenY - 44, opacity }          // screenY = keyboard top in screen coords; shift up by its height
          : { bottom: windowHeight - screenY - bottomInset, opacity },
      ]}
      pointerEvents="box-none"
    >
      <TouchableOpacity
        onPress={action.onPress}
        style={styles.doneBtn}
        activeOpacity={0.75}
        hitSlop={{ top: 8, bottom: 8, left: 12, right: 12 }}
      >
        <Text style={styles.doneBtnText}>{action.label}</Text>
      </TouchableOpacity>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 44,
    justifyContent: 'center',
    zIndex: 100,
    alignItems: 'flex-end',
    paddingHorizontal: 12,
  },
  doneBtn: {
    paddingVertical: 7,
    paddingHorizontal: 16,
    backgroundColor: '#4F46E5',
    borderRadius: 8,
  },
  doneBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#fff',
    letterSpacing: 0.2,
  },
});

export default KeyboardToolbar;
