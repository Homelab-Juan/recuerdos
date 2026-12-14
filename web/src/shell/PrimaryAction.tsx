import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { ActionIcon, Box } from '@mantine/core';

/**
 * Shell primary-action mechanism (redesign task 08, SPEC Shell):
 * pages register the current domain's primary action; the shell
 * renders it as the 56px round FAB above the mobile tab bar
 * (Finance: Add transaction). Registration is token-guarded so a
 * stale page unmounting during a route change cannot clear a newer
 * page's action. Pages should pass a memoized action object.
 */
export interface PrimaryActionDef {
  label: string;
  icon: ReactNode;
  onPress: () => void;
}

interface PrimaryActionContextValue {
  action: PrimaryActionDef | null;
  register: (token: object, action: PrimaryActionDef) => void;
  unregister: (token: object) => void;
}

const PrimaryActionContext = createContext<PrimaryActionContextValue>({
  action: null,
  register: () => undefined,
  unregister: () => undefined,
});

export function PrimaryActionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ token: object; action: PrimaryActionDef } | null>(null);

  const register = useCallback((token: object, action: PrimaryActionDef) => {
    setState({ token, action });
  }, []);

  const unregister = useCallback((token: object) => {
    setState((current) => (current && current.token === token ? null : current));
  }, []);

  return (
    <PrimaryActionContext.Provider value={{ action: state?.action ?? null, register, unregister }}>
      {children}
    </PrimaryActionContext.Provider>
  );
}

export function usePrimaryAction(action: PrimaryActionDef | null): void {
  const ctx = useContext(PrimaryActionContext);
  const tokenRef = useRef<object | null>(null);
  if (tokenRef.current === null) tokenRef.current = {};
  const token = tokenRef.current;
  const { register, unregister } = ctx;

  useEffect(() => {
    if (!action) return;
    register(token, action);
    return () => unregister(token);
  }, [action, register, token, unregister]);
}

/**
 * Registers an action from inside the provider subtree (components
 * above the provider — e.g. App itself — would read the noop default
 * context). Pages further down call usePrimaryAction directly.
 */
export function PrimaryActionRegistrar({ action }: { action: PrimaryActionDef | null }) {
  usePrimaryAction(action);
  return null;
}

/** The FAB itself: fixed above the mobile tab bar, hidden ≥sm and
 *  whenever no page has registered an action. */
export function PrimaryActionFab() {
  const { action } = useContext(PrimaryActionContext);
  if (!action) return null;
  return (
    <Box
      hiddenFrom="sm"
      style={{
        position: 'fixed',
        right: 16,
        bottom: 'calc(68px + env(safe-area-inset-bottom) + 16px)',
        // Below Mantine Drawer's layer (200) so an open sheet covers the FAB.
        zIndex: 100,
      }}
    >
      <ActionIcon
        size={56}
        radius="xl"
        variant="filled"
        aria-label={action.label}
        data-testid="primary-action-btn"
        onClick={action.onPress}
        style={{
          backgroundColor: 'var(--rz-accent)',
          color: 'var(--rz-accent-fg)',
          boxShadow: '0 4px 16px rgba(0, 0, 0, 0.35)',
        }}
      >
        {action.icon}
      </ActionIcon>
    </Box>
  );
}
