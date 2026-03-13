/**
 * KeyboardToolbar
 *
 * A platform-native-style input accessory bar powered by
 * react-native-keyboard-controller. It sticks directly above the on-screen
 * keyboard whenever it is visible and includes prev/next navigation arrows
 * plus a customisable "Done" button.
 *
 * Usage:
 *   1. Place <KeyboardToolbarProvider> near the root (e.g. _layout.tsx) and
 *      render <KeyboardToolbar /> inside it (once, globally).
 *      Both must live inside <KeyboardProvider> from react-native-keyboard-controller.
 *   2. In any screen, call `useKeyboardAction(label, handler)` to override the
 *      Done button label and action while that component is mounted. The context
 *      resets to the default ("Hecho" / Keyboard.dismiss) automatically on
 *      unmount.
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
import { Keyboard } from 'react-native';
import {
    KeyboardToolbar as RNKCKeyboardToolbar,
} from 'react-native-keyboard-controller';
import { t } from '../../src/i18n';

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
  label: t('keyboard.done'),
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

/**
 * Render this once at the root (inside both KeyboardProvider and
 * KeyboardToolbarProvider).  It sticks to the top of the keyboard and shows
 * prev / next arrows for input navigation plus the context-driven Done button.
 *
 * Uses the compound-component API introduced in react-native-keyboard-controller 1.20.
 *  - <Done text>    — label driven by the current context action
 *  - <Done onPress> — calls e.preventDefault() so the library doesn't dismiss
 *                     the keyboard a second time; our handler does it instead.
 */
export function KeyboardToolbar() {
  const { action } = useContext(KeyboardToolbarContext);

  return (
    <RNKCKeyboardToolbar>
      <RNKCKeyboardToolbar.Prev />
      <RNKCKeyboardToolbar.Next />
      <RNKCKeyboardToolbar.Done
        text={action.label}
        onPress={(e) => {
          e.preventDefault();
          action.onPress();
        }}
      />
    </RNKCKeyboardToolbar>
  );
}

export default KeyboardToolbar;
