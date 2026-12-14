import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { PrincipalScope } from '../auth/scoped';
import {
  initFinance,
  type FinanceDiagnostics,
  type FinanceRuntime,
  type FinanceSyncStatus,
} from './store';
import type { FinanceFailureRecord, FinancePendingOp } from './outbox';

/**
 * App-level finance runtime provider (redesign task 03, D6a).
 *
 * Owns the offline runtime lifecycle for the authenticated principal
 * — init/dispose per principal, the diagnostics/pending poll that
 * reports sync status to the shell, the failure subscription, and
 * reporting the runtime upward for the logout-with-pending gate —
 * so finance pages can mount/unmount freely without disposing the
 * runtime. Behavior is lifted verbatim from the former FinancePanel
 * lifecycle effects; characterization evidence is the unchanged
 * offline-finance e2e suite (logout gate, multi-tab dispose,
 * Finance → Health → Finance queued-operation retention), green
 * before and after this move.
 */
export interface FinanceContextValue {
  runtime: FinanceRuntime | null;
  initError: string | null;
  diag: FinanceDiagnostics | null;
  pendingOps: FinancePendingOp[];
  failures: FinanceFailureRecord[];
}

const FinanceContext = createContext<FinanceContextValue>({
  runtime: null,
  initError: null,
  diag: null,
  pendingOps: [],
  failures: [],
});

export function useFinanceContext(): FinanceContextValue {
  return useContext(FinanceContext);
}

export function FinanceProvider(props: {
  scope: PrincipalScope | null;
  onSessionExpired: (reason: string) => void;
  onRuntimeReady?: (runtime: FinanceRuntime | null) => void;
  onSyncStatus?: (status: FinanceSyncStatus | null) => void;
  children: ReactNode;
}) {
  const [runtime, setRuntime] = useState<FinanceRuntime | null>(null);
  const [initError, setInitError] = useState<string | null>(null);
  const [diag, setDiag] = useState<FinanceDiagnostics | null>(null);
  const [pendingOps, setPendingOps] = useState<FinancePendingOp[]>([]);
  const [failures, setFailures] = useState<FinanceFailureRecord[]>([]);

  const scopeUserId = props.scope?.userId;
  const scopeHouseholdId = props.scope?.householdId;
  const onSessionExpiredRef = useRef(props.onSessionExpired);
  onSessionExpiredRef.current = props.onSessionExpired;

  useEffect(() => {
    if (!scopeUserId || !scopeHouseholdId) return;
    let cancelled = false;
    let rt: FinanceRuntime | null = null;
    setInitError(null);
    void initFinance(
      { userId: scopeUserId, householdId: scopeHouseholdId },
      { onAuthExpired: (reason) => onSessionExpiredRef.current(reason) },
    )
      .then((r) => {
        rt = r;
        if (!cancelled) setRuntime(r);
        else void r.dispose();
      })
      .catch(() => {
        if (!cancelled) setInitError('Finance storage could not be initialized on this device.');
      });
    return () => {
      cancelled = true;
      if (rt) void rt.dispose();
      setRuntime(null);
      setDiag(null);
      setPendingOps([]);
      setFailures([]);
    };
  }, [scopeUserId, scopeHouseholdId]);

  // Diagnostics/pending poll — moved verbatim from FinancePanel.
  const onSyncStatus = props.onSyncStatus;
  useEffect(() => {
    if (!runtime) return;
    let cancelled = false;
    const tick = async () => {
      const d = runtime.diagnostics();
      setDiag(d);
      const ops = await runtime.refreshPending().catch(() => []);
      if (!cancelled) {
        setPendingOps(ops);
        onSyncStatus?.({
          online: d.online,
          queued: ops.length,
          syncInAnotherTab: !d.isOfflineEnabled && d.outboxReady,
          storageWarning: runtime.queueUnavailableReason(),
        });
      }
    };
    void tick();
    const id = window.setInterval(() => void tick(), 500);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void tick();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
      onSyncStatus?.(null);
    };
  }, [runtime, onSyncStatus]);

  useEffect(() => {
    if (!runtime) return;
    const fn = () => setFailures(runtime.failures());
    fn();
    return runtime.subscribeFailures(fn);
  }, [runtime]);

  // M11 deterministic reconciliation points: finance init and
  // returning to the foreground generate elapsed credit statements
  // and attempt due settlements (no timers while closed).
  useEffect(() => {
    if (!runtime) return;
    void runtime.reconcileCredit();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void runtime.reconcileCredit();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [runtime]);

  // Logout-with-pending gate (ADR 0011 D8): report runtime upward.
  const onRuntimeReady = props.onRuntimeReady;
  useEffect(() => {
    onRuntimeReady?.(runtime);
    return () => onRuntimeReady?.(null);
  }, [runtime, onRuntimeReady]);

  return (
    <FinanceContext.Provider value={{ runtime, initError, diag, pendingOps, failures }}>
      {props.children}
    </FinanceContext.Provider>
  );
}
