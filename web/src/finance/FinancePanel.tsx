/**
 * Finance panel (M7): accounts, transactions, transfers, taxonomy and
 * scoped summaries. Reads come from principal-scoped TanStack DB
 * collections (server-authorized projections only); writes are
 * ONLINE-ONLY direct API calls in this milestone — the UI says so and
 * only shows success after the server confirms. The server remains
 * authoritative for every authorization decision.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Group,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
} from '@mantine/core';
import { useLiveQuery } from '@tanstack/react-db';
import type { PrincipalScope } from '../auth/scoped';
import {
  archiveAccount,
  createAccount,
  createCategory,
  createPayee,
  deleteCategory,
  getSummary,
  getTransaction,
  updateAccount,
  updateCategory,
  updatePayee,
  FinanceApiError,
  type FinanceAccount,
  type FinanceCategory,
  type FinanceSummary,
  type FinanceTransaction,
} from './api';
import { formatMinor, parseAmountToMinor, todayLocalDate } from './money';
import {
  initFinance,
  FINANCE_TXN_WORKING_SET,
  FinancePendingRecordError,
  FinanceQueueUnavailableError,
  type FinanceDiagnostics,
  type FinanceRuntime,
  type FinanceSyncStatus,
  type QueuedFinanceOp,
} from './store';
import { KIND_LABELS, type FinanceFailureRecord, type FinancePendingOp } from './outbox';
import { scopedNamespace } from '../auth/scoped';

function randomKey(): string {
  return crypto.randomUUID();
}

function errText(e: unknown): string {
  if (e instanceof FinanceApiError) {
    if (e.code === 'record_conflict') {
      const cur = e.details?.currentRevision;
      return `This record changed since you loaded it${typeof cur === 'number' ? ` (now revision ${cur})` : ''}. Latest data has been reloaded — please review and try again.`;
    }
    return e.message;
  }
  if (e instanceof Error) return e.message;
  return 'Something went wrong.';
}

interface PanelCtx {
  runtime: FinanceRuntime;
  userId: string;
  pendingRecordIds: ReadonlySet<string>;
  diag: FinanceDiagnostics | null;
  onSessionExpired: (reason: string) => void;
  notify: (msg: string) => void;
  fail: (msg: string) => void;
  clearMessages: () => void;
  refresh: () => Promise<void>;
}

function usePanelActions(
  runtime: FinanceRuntime | null,
  userId: string,
  pendingRecordIds: ReadonlySet<string>,
  diag: FinanceDiagnostics | null,
  onSessionExpired: (reason: string) => void,
  setNotice: (m: string | null) => void,
  setError: (m: string | null) => void,
): PanelCtx | null {
  const refresh = useCallback(async () => {
    await runtime?.refetchAll();
  }, [runtime]);
  if (!runtime) return null;
  return {
    runtime,
    userId,
    pendingRecordIds,
    diag,
    onSessionExpired,
    notify: (m) => {
      setNotice(m);
      setError(null);
    },
    fail: (m) => {
      setError(m);
      setNotice(null);
    },
    clearMessages: () => {
      setNotice(null);
      setError(null);
    },
    refresh,
  };
}

/** Run a mutation: guards 401 -> session-expired flow, surfaces errors. */
async function run(
  ctx: PanelCtx,
  fn: () => Promise<unknown>,
  success: string,
): Promise<boolean> {
  ctx.clearMessages();
  try {
    await fn();
    ctx.notify(success);
    await ctx.refresh();
    return true;
  } catch (e) {
    if (e instanceof FinanceApiError && e.status === 401) {
      ctx.onSessionExpired('Your session has expired. Please log in again.');
      return false;
    }
    ctx.fail(errText(e));
    await ctx.refresh().catch(() => undefined);
    return false;
  }
}

/**
 * Track a queued outbox operation truthfully (ADR 0011 D1/D7):
 * "queued" is claimed only after durable persistence is observed;
 * form clearing happens at that point; terminal failures surface
 * via the runtime failure records (rendered below the notices).
 */
function trackOp(
  ctx: PanelCtx,
  op: QueuedFinanceOp,
  texts: { queued: string; synced: string },
  onDurable?: () => void,
): void {
  ctx.clearMessages();
  let settledDone = false;
  void op.durable.then(
    () => {
      onDurable?.();
      if (!settledDone) ctx.notify(texts.queued);
    },
    (e: unknown) => {
      ctx.fail(
        e instanceof FinanceQueueUnavailableError || e instanceof FinancePendingRecordError
          ? e.message
          : 'This change could not be saved on this device. Nothing was claimed as saved — please try again.',
      );
    },
  );
  void op.settled.then(
    () => {
      settledDone = true;
      ctx.notify(texts.synced);
      void ctx.refresh().catch(() => undefined);
    },
    () => {
      settledDone = true;
      const failure = ctx.runtime.failures().find((f) => f.id === op.id);
      if (failure?.code === 'record_conflict') {
        const cur = failure.currentRevision;
        ctx.fail(
          `This record changed since you loaded it${typeof cur === 'number' ? ` (now revision ${cur})` : ''}. Your change was not applied — review the conflict below.`,
        );
      }
      // Other terminal failures are shown as failure records below.
    },
  );
}

function describeRow(row: FinanceTransaction): string {
  const parts = [formatMinor(row.amountMinor, row.currencyCode), row.transactionDate];
  if (row.description) parts.push(row.description);
  return parts.join(' · ');
}

/**
 * Terminal failure / conflict card (ADR 0011 D7). For record_conflict
 * the current server row is fetched through the authorized endpoint
 * and shown next to the intended local change; resolution is always
 * an explicit user act — discard, or re-apply as a new operation
 * against the latest visible revision (fresh idempotency key inside
 * the executor queue). Never auto-retried with a newer revision.
 */
function ConflictCard({ ctx, failure }: { ctx: PanelCtx; failure: FinanceFailureRecord }) {
  const recordId = failure.recordIds[0];
  const intended = failure.intended[0];
  const [serverRow, setServerRow] = useState<FinanceTransaction | null>(null);
  const [serverGone, setServerGone] = useState(false);
  const isConflict = failure.code === 'record_conflict' && (failure.kind === 'update' || failure.kind === 'void');

  useEffect(() => {
    if (!isConflict || !recordId) return;
    let cancelled = false;
    void getTransaction(recordId).then(
      (row) => {
        if (!cancelled) setServerRow(row);
      },
      (e: unknown) => {
        if (cancelled) return;
        if (e instanceof FinanceApiError && e.status === 401) {
          ctx.onSessionExpired('Your session has expired. Please log in again.');
        } else {
          // Existence-hiding 404 (or any fetch failure): stay generic.
          setServerGone(true);
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [isConflict, recordId]);

  const discard = () => ctx.runtime.clearFailure(failure.id);

  const reapply = () => {
    if (!serverRow || !intended) return;
    try {
      const op =
        failure.kind === 'void'
          ? ctx.runtime.queueVoidTransaction(
              serverRow,
              serverRow.type === 'transfer_leg' ? serverRow.counterpartTransactionId : undefined,
            )
          : ctx.runtime.queueUpdateTransaction(serverRow, {
              type: intended.type,
              amountMinor: intended.amountMinor,
              transactionDate: intended.transactionDate,
              description: intended.description,
              payeeId: intended.payeeId ?? null,
              categoryId: intended.categoryId ?? null,
            });
      ctx.runtime.clearFailure(failure.id);
      trackOp(ctx, op, {
        queued: 'Change saved on this device — waiting to sync.',
        synced: failure.kind === 'void' ? 'Transaction voided.' : 'Transaction updated.',
      });
    } catch (e) {
      ctx.fail(errText(e));
    }
  };

  return (
    <Alert color="red" data-testid="finance-conflict" withCloseButton onClose={discard}>
      <Stack gap="xs">
        <Text size="sm" fw={600}>
          {KIND_LABELS[failure.kind]} could not be synchronized
          {failure.code === 'record_conflict' ? ' — this record changed on the server' : ` (${failure.code})`}.
        </Text>
        {isConflict && intended ? (
          <>
            <Text size="sm">
              Your change (not applied): {describeRow(intended)}
            </Text>
            {serverRow ? (
              <Text size="sm">
                Current server version (revision {serverRow.revision}): {describeRow(serverRow)}
              </Text>
            ) : serverGone ? (
              <Text size="sm">
                The server version is no longer available to you. Your change was not applied.
              </Text>
            ) : (
              <Text size="sm" c="dimmed">Loading the current server version…</Text>
            )}
            <Group>
              <Button size="compact-sm" variant="light" color="red" onClick={discard}>
                Discard my change
              </Button>
              <Button size="compact-sm" onClick={reapply} disabled={!serverRow} data-testid="conflict-reapply">
                {failure.kind === 'void' ? 'Void the latest revision' : 'Re-apply on latest revision'}
              </Button>
            </Group>
          </>
        ) : (
          <>
            <Text size="sm">
              This change was not applied on the server
              {failure.message ? `: ${failure.message}` : '.'} Nothing was overwritten.
            </Text>
            <Group>
              <Button size="compact-sm" variant="light" color="red" onClick={discard}>
                Dismiss
              </Button>
            </Group>
          </>
        )}
      </Stack>
    </Alert>
  );
}

export default function FinancePanel(props: {
  scope: PrincipalScope;
  onSessionExpired: (reason: string) => void;
  onRuntimeReady?: (runtime: FinanceRuntime | null) => void;
  onSyncStatus?: (status: FinanceSyncStatus | null) => void;
}) {
  const [runtime, setRuntime] = useState<FinanceRuntime | null>(null);
  const [initError, setInitError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<FinanceSummary | null>(null);
  const [summaryMeta, setSummaryMeta] = useState<{
    from: string;
    to: string;
    syncedAt: string;
    stale: boolean;
  } | null>(null);
  const [summaryUnavailable, setSummaryUnavailable] = useState(false);
  const [diag, setDiag] = useState<FinanceDiagnostics | null>(null);
  const [pendingOps, setPendingOps] = useState<FinancePendingOp[]>([]);
  const [failures, setFailures] = useState<FinanceFailureRecord[]>([]);
  const [from, setFrom] = useState(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
  });
  const [to, setTo] = useState(todayLocalDate);

  useEffect(() => {
    let cancelled = false;
    let rt: FinanceRuntime | null = null;
    void initFinance(props.scope, { onAuthExpired: props.onSessionExpired })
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
    };
  }, [props.scope.userId, props.scope.householdId]);

  // Diagnostics/pending poll (PoC pattern): background timers are
  // throttled, so also refresh immediately on foreground return.
  // The sync snapshot is reported to the shell (household card +
  // Settings tab); Finance itself shows no status chrome.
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

  // Let App enforce the logout-with-pending policy (ADR 0011 D8):
  // the runtime is reported upward and cleared on unmount/switch.
  const onRuntimeReady = props.onRuntimeReady;
  useEffect(() => {
    onRuntimeReady?.(runtime);
    return () => onRuntimeReady?.(null);
  }, [runtime, onRuntimeReady]);

  const summaryCacheKey = `recuerdos-summary-${scopedNamespace(props.scope)}`;
  const loadSummary = useCallback(async () => {
    try {
      const fresh = await getSummary(from || undefined, to || undefined);
      setSummary(fresh);
      setSummaryUnavailable(false);
      const meta = { from, to, syncedAt: new Date().toISOString(), stale: false };
      setSummaryMeta(meta);
      try {
        localStorage.setItem(summaryCacheKey, JSON.stringify({ summary: fresh, ...meta }));
      } catch {
        /* cache is best-effort */
      }
    } catch (e) {
      if (e instanceof FinanceApiError && e.status === 401) {
        props.onSessionExpired('Your session has expired. Please log in again.');
        return;
      }
      // Offline: fall back to the last successful server summary for
      // this exact period, labelled stale — never subset aggregates.
      try {
        const raw = localStorage.getItem(summaryCacheKey);
        if (raw) {
          const cached = JSON.parse(raw) as {
            summary: FinanceSummary;
            from: string;
            to: string;
            syncedAt: string;
          };
          if (cached.from === from && cached.to === to) {
            setSummary(cached.summary);
            setSummaryMeta({ from: cached.from, to: cached.to, syncedAt: cached.syncedAt, stale: true });
            setSummaryUnavailable(false);
            return;
          }
        }
      } catch {
        /* ignore corrupt cache */
      }
      setSummaryUnavailable(true);
    }
  }, [from, to, summaryCacheKey]);

  useEffect(() => {
    if (runtime) void loadSummary();
  }, [runtime, loadSummary]);

  // Unconditional bounded-working-set refetch on reconnect/foreground
  // (ADR 0011 D9; executor delivery plus this refetch converge tabs).
  useEffect(() => {
    if (!runtime) return;
    const refetch = () => {
      void runtime.refetchAll().catch(() => undefined);
      void loadSummary();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') refetch();
    };
    window.addEventListener('online', refetch);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('online', refetch);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [runtime, loadSummary]);

  const pendingRecordIds = useMemo(
    () => new Set(pendingOps.flatMap((o) => o.recordIds)),
    [pendingOps],
  );
  const ctx = usePanelActions(
    runtime,
    props.scope.userId,
    pendingRecordIds,
    diag,
    props.onSessionExpired,
    setNotice,
    setError,
  );
  const refreshAll = useCallback(async () => {
    await runtime?.refetchAll();
    await loadSummary();
  }, [runtime, loadSummary]);

  if (initError) {
    return (
      <Alert color="red" data-testid="finance-init-error">
        {initError}
      </Alert>
    );
  }
  if (!ctx) {
    return <Text c="dimmed">Loading your finance data…</Text>;
  }
  const panelCtx: PanelCtx = { ...ctx, refresh: refreshAll };

  const queueBlockReason = panelCtx.runtime.queueUnavailableReason();
  return (
    <Stack gap="md" data-testid="finance-panel">
      {queueBlockReason && (
        <Alert color="yellow" data-testid="finance-storage-warning">
          {queueBlockReason}
        </Alert>
      )}
      {failures.map((f) => (
        <ConflictCard key={f.id} ctx={panelCtx} failure={f} />
      ))}
      {notice && (
        <Alert color="green" data-testid="finance-notice">
          {notice}
        </Alert>
      )}
      {error && (
        <Alert color="red" data-testid="finance-error">
          {error}
        </Alert>
      )}

      <Card withBorder padding="md" data-testid="finance-summary">
        <Stack gap="xs">
          <Text fw={600}>Overview</Text>
          {summary ? (
            <SimpleGrid cols={{ base: 1, sm: 3 }}>
              <Stack gap={0}>
                <Text size="xs" c="dimmed">Total (accounts you can see)</Text>
                <Text fw={600} data-testid="summary-total">
                  {formatMinor(summary.totalBalanceMinor, summary.currencyCode)}
                </Text>
              </Stack>
              <Stack gap={0}>
                <Text size="xs" c="dimmed">Shared accounts</Text>
                <Text data-testid="summary-shared">
                  {formatMinor(summary.sharedBalanceMinor, summary.currencyCode)}
                </Text>
              </Stack>
              <Stack gap={0}>
                <Text size="xs" c="dimmed">Your private accounts</Text>
                <Text data-testid="summary-private">
                  {formatMinor(summary.privateBalanceMinor, summary.currencyCode)}
                </Text>
              </Stack>
            </SimpleGrid>
          ) : summaryUnavailable ? (
            <Text size="sm" c="dimmed" data-testid="summary-unavailable">
              Server totals are unavailable right now (you may be offline). Connect to load them —
              totals are never estimated from the offline subset.
            </Text>
          ) : (
            <Text size="sm" c="dimmed">Loading totals…</Text>
          )}
          {summary && summaryMeta && (
            <Text size="xs" c="dimmed" data-testid="summary-meta">
              Server totals for {summaryMeta.from} to {summaryMeta.to}, last synchronized{' '}
              {new Date(summaryMeta.syncedAt).toLocaleString()}
              {summaryMeta.stale ? ' — may be stale while offline' : ''}.
              {pendingOps.length > 0
                ? ' Queued changes are not included until they synchronize.'
                : ''}
            </Text>
          )}
          <Group grow>
            <TextInput type="date" label="Period from" value={from} onChange={(e) => setFrom(e.currentTarget.value)} />
            <TextInput type="date" label="Period to" value={to} onChange={(e) => setTo(e.currentTarget.value)} />
          </Group>
          {summary && (
            <Group gap="lg">
              <Text size="sm">
                Income <Text span fw={600}>{formatMinor(summary.incomeMinor, summary.currencyCode)}</Text>
              </Text>
              <Text size="sm">
                Expenses <Text span fw={600}>{formatMinor(-summary.expenseMinor, summary.currencyCode)}</Text>
              </Text>
              <Text size="sm">
                Net <Text span fw={600}>{formatMinor(summary.netMinor, summary.currencyCode)}</Text>
              </Text>
            </Group>
          )}
          {summary && summary.byCategory.length > 0 && (
            <Stack gap={2}>
              <Text size="sm" fw={600}>By category (period)</Text>
              {summary.byCategory.map((ct) => (
                <Text size="sm" key={ct.categoryId || ct.categoryName}>
                  {ct.categoryName || 'Uncategorised'}:{' '}
                  {ct.incomeMinor > 0 && <>+{formatMinor(ct.incomeMinor, summary.currencyCode)} </>}
                  {ct.expenseMinor > 0 && <>{formatMinor(-ct.expenseMinor, summary.currencyCode)}</>}
                </Text>
              ))}
            </Stack>
          )}
        </Stack>
      </Card>

      <AccountsSection ctx={panelCtx} />
      <TransactionsSection ctx={panelCtx} />
      <TransferSection ctx={panelCtx} />
      <TaxonomySection ctx={panelCtx} />
    </Stack>
  );
}

// ---------------------------------------------------------------- accounts

function AccountsSection({ ctx }: { ctx: PanelCtx }) {
  const { data } = useLiveQuery((q) => q.from({ accounts: ctx.runtime.accounts }));
  const accounts = [...data].sort((a, b) => {
    if (a.visibility !== b.visibility) return a.visibility === 'shared' ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  const [name, setName] = useState('');
  const [type, setType] = useState<string>('checking');
  const [visibility, setVisibility] = useState<string>('shared');
  const [opening, setOpening] = useState('');
  const idemKey = useRef(randomKey());
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');

  const [submitBusy, setSubmitBusy] = useState(false);
  const submit = async () => {
    if (submitBusy) return;
    let openingMinor = 0;
    try {
      openingMinor = opening.trim() === '' ? 0 : parseAmountToMinor(opening);
    } catch (e) {
      ctx.fail(errText(e));
      return;
    }
    const submittedName = name.trim();
    const submittedOpening = opening;
    // Capture-and-rotate the idempotency key synchronously: rotating
    // only after run() returns races the success notice (a fast
    // second submit would reuse the key with a different payload).
    // The button is disabled while busy (double-click protection).
    const key = idemKey.current;
    idemKey.current = randomKey();
    setSubmitBusy(true);
    try {
      const ok = await run(
        ctx,
        () =>
          createAccount(
            { name: submittedName, type: type as FinanceAccount['type'], visibility: visibility as FinanceAccount['visibility'], openingBalanceMinor: openingMinor },
            key,
          ),
        'Account created.',
      );
      if (ok) {
        // Clear only fields the user has not edited since submitting.
        setName((cur) => (cur.trim() === submittedName ? '' : cur));
        setOpening((cur) => (cur === submittedOpening ? '' : cur));
      }
    } finally {
      setSubmitBusy(false);
    }
  };

  return (
    <Card withBorder padding="md">
      <Stack gap="sm">
        <Text fw={600}>Accounts</Text>
        {accounts.length === 0 ? (
          <Text size="sm" c="dimmed" data-testid="accounts-empty">
            No accounts yet. Create your first shared account below.
          </Text>
        ) : (
          <Stack gap="xs" data-testid="account-list">
            {accounts.map((ac) => (
              <Group key={ac.id} justify="space-between" data-testid="account-item">
                <Group gap="xs">
                  <Text fw={500}>{ac.name}</Text>
                  <Badge color={ac.visibility === 'shared' ? 'blue' : 'grape'} size="sm">
                    {ac.visibility === 'shared' ? 'Shared' : 'Private · yours'}
                  </Badge>
                  <Badge variant="light" size="sm">{ac.type}</Badge>
                  {ac.archivedAt && <Badge color="gray" size="sm">Archived</Badge>}
                </Group>
                <Group gap="xs">
                  <Text fw={600}>{formatMinor(ac.balanceMinor, ac.currencyCode)}</Text>
                  {renaming === ac.id ? (
                    <>
                      <TextInput
                        size="xs"
                        value={renameValue}
                        onChange={(e) => setRenameValue(e.currentTarget.value)}
                        aria-label="New account name"
                        style={{ flex: 1, minWidth: 140 }}
                      />
                      <Button
                        size="compact-sm"
                        onClick={() =>
                          void run(ctx, () => updateAccount(ac.id, renameValue.trim(), ac.revision), 'Account renamed.').then(
                            (ok) => ok && setRenaming(null),
                          )
                        }
                      >
                        Save
                      </Button>
                    </>
                  ) : (
                    <Button
                      size="compact-sm"
                      variant="subtle"
                      onClick={() => {
                        setRenaming(ac.id);
                        setRenameValue(ac.name);
                      }}
                    >
                      Rename
                    </Button>
                  )}
                  {!ac.archivedAt && (
                    <Button
                      size="compact-sm"
                      variant="light"
                      color="gray"
                      onClick={() => void run(ctx, () => archiveAccount(ac.id, ac.revision), 'Account archived. Its history is kept.')}
                    >
                      Archive
                    </Button>
                  )}
                </Group>
              </Group>
            ))}
          </Stack>
        )}
        <SimpleGrid cols={{ base: 1, sm: 2, lg: 4 }}>
          <TextInput label="Account name" value={name} onChange={(e) => setName(e.currentTarget.value)} />
          <Select
            label="Type"
            value={type}
            onChange={(v) => setType(v ?? 'checking')}
            data={[
              { value: 'checking', label: 'Checking' },
              { value: 'savings', label: 'Savings' },
              { value: 'cash', label: 'Cash' },
            ]}
          />
          <Select
            label="Visibility"
            data-testid="account-visibility"
            value={visibility}
            onChange={(v) => setVisibility(v ?? 'shared')}
            data={[
              { value: 'shared', label: 'Shared (both members)' },
              { value: 'private', label: 'Private (only me)' },
            ]}
          />
          <TextInput label="Opening balance (€, optional)" value={opening} onChange={(e) => setOpening(e.currentTarget.value)} placeholder="0,00" />
        </SimpleGrid>
        <Group grow>
          <Button onClick={() => void submit()} disabled={!name.trim() || submitBusy} loading={submitBusy} data-testid="create-account-btn">
            Create account
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}

// ------------------------------------------------------------ transactions

function TransactionsSection({ ctx }: { ctx: PanelCtx }) {
  const accLive = useLiveQuery((q) => q.from({ accounts: ctx.runtime.accounts }));
  const txnLive = useLiveQuery((q) => q.from({ transactions: ctx.runtime.transactions }));
  const catLive = useLiveQuery((q) => q.from({ categories: ctx.runtime.categories }));
  const payLive = useLiveQuery((q) => q.from({ payees: ctx.runtime.payees }));

  const accounts = [...accLive.data]
    .filter((a) => !a.archivedAt)
    .sort((a, b) => {
      if (a.visibility !== b.visibility) return a.visibility === 'shared' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  const transactions = [...txnLive.data].sort((a, b) =>
    b.transactionDate.localeCompare(a.transactionDate) || b.createdAt.localeCompare(a.createdAt),
  );
  const categories = [...catLive.data].filter((c) => !c.archivedAt);
  const payees = [...payLive.data].filter((p) => !p.archivedAt);

  // Filters (presentation over the authorized working set).
  const [fAccount, setFAccount] = useState<string | null>(null);
  const [fCategory, setFCategory] = useState<string | null>(null);
  const [fType, setFType] = useState<string | null>(null);
  const [fFrom, setFFrom] = useState('');
  const [fTo, setFTo] = useState('');

  // Create form.
  const [accountId, setAccountId] = useState<string | null>(null);
  const [kind, setKind] = useState<string>('expense');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayLocalDate);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [payeeId, setPayeeId] = useState<string | null>(null);
  const [description, setDescription] = useState('');

  // Edit form.
  const [editing, setEditing] = useState<FinanceTransaction | null>(null);
  const [editAmount, setEditAmount] = useState('');
  const [editKind, setEditKind] = useState<string>('expense');
  const [editDate, setEditDate] = useState('');
  const [editCategory, setEditCategory] = useState<string | null>(null);
  const [editPayee, setEditPayee] = useState<string | null>(null);
  const [editDesc, setEditDesc] = useState('');
  const [confirmVoid, setConfirmVoid] = useState<string | null>(null);

  const filtered = transactions.filter(
    (tx) =>
      (!fAccount || tx.accountId === fAccount) &&
      (!fCategory || tx.categoryId === fCategory) &&
      (!fType || tx.type === fType) &&
      (!fFrom || tx.transactionDate >= fFrom) &&
      (!fTo || tx.transactionDate <= fTo),
  );

  const categoryOptions = (forKind: string) =>
    categories
      .filter((c) => c.kind === 'both' || c.kind === forKind)
      .map((c) => ({ value: c.id, label: c.name }));

  const queueBlocked = ctx.runtime.queueUnavailableReason() !== null;

  const submitCreate = () => {
    const acct = accounts.find((a) => a.id === (accountId ?? accounts[0]?.id));
    if (!acct) {
      ctx.fail('Create an account first.');
      return;
    }
    let magnitude: number;
    try {
      magnitude = parseAmountToMinor(amount);
    } catch (e) {
      ctx.fail(errText(e));
      return;
    }
    if (magnitude === 0) {
      ctx.fail('Amount must not be zero.');
      return;
    }
    const now = new Date().toISOString();
    const row: FinanceTransaction = {
      id: randomKey(),
      accountId: acct.id,
      accountName: acct.name,
      accountVisibility: acct.visibility,
      type: kind as FinanceTransaction['type'],
      amountMinor: kind === 'expense' ? -Math.abs(magnitude) : Math.abs(magnitude),
      currencyCode: acct.currencyCode,
      transactionDate: date,
      description: description.trim(),
      payeeId: payeeId ?? undefined,
      payeeName: payees.find((p) => p.id === payeeId)?.name,
      categoryId: categoryId ?? undefined,
      categoryName: categories.find((c) => c.id === categoryId)?.name,
      createdBy: ctx.userId,
      updatedBy: ctx.userId,
      createdAt: now,
      updatedAt: now,
      revision: 1,
    };
    try {
      const op = ctx.runtime.queueCreateTransaction(row);
      trackOp(
        ctx,
        op,
        {
          queued: 'Saved on this device — waiting to sync.',
          synced: 'Transaction synchronized.',
        },
        () => {
          setAmount((cur) => (cur === amount ? '' : cur));
          setDescription((cur) => (cur === description ? '' : cur));
        },
      );
    } catch (e) {
      ctx.fail(errText(e));
    }
  };

  const startEdit = (tx: FinanceTransaction) => {
    setEditing(tx);
    setEditAmount(String(Math.abs(tx.amountMinor) / 100));
    setEditKind(tx.amountMinor < 0 ? 'expense' : 'income');
    setEditDate(tx.transactionDate);
    setEditCategory(tx.categoryId ?? null);
    setEditPayee(tx.payeeId ?? null);
    setEditDesc(tx.description);
  };

  const submitEdit = () => {
    if (!editing) return;
    let magnitude: number;
    try {
      magnitude = parseAmountToMinor(editAmount);
    } catch (e) {
      ctx.fail(errText(e));
      return;
    }
    try {
      const op = ctx.runtime.queueUpdateTransaction(editing, {
        type: editKind,
        amountMinor: editKind === 'expense' ? -Math.abs(magnitude) : Math.abs(magnitude),
        transactionDate: editDate,
        description: editDesc.trim(),
        categoryId: editCategory,
        payeeId: editPayee,
      });
      trackOp(
        ctx,
        op,
        { queued: 'Edit saved on this device — waiting to sync.', synced: 'Transaction updated.' },
        () => setEditing(null),
      );
    } catch (e) {
      ctx.fail(errText(e));
    }
  };

  return (
    <Card withBorder padding="md">
      <Stack gap="sm">
        <Text fw={600}>Transactions</Text>

        <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }}>
          <Select
            label="Account"
            value={accountId ?? accounts[0]?.id ?? null}
            onChange={setAccountId}
            data-testid="txn-account-select"
            data={accounts.map((a) => ({ value: a.id, label: `${a.name} (${a.visibility})` }))}
            placeholder="Choose account"
          />
          <SegmentedControl
            aria-label="Transaction kind"
            value={kind}
            onChange={setKind}
            data={[
              { value: 'expense', label: 'Expense' },
              { value: 'income', label: 'Income' },
            ]}
          />
          <TextInput label="Amount (€)" value={amount} onChange={(e) => setAmount(e.currentTarget.value)} placeholder="12,34" data-testid="txn-amount" />
          <TextInput type="date" label="Date" value={date} onChange={(e) => setDate(e.currentTarget.value)} />
          <Select
            label="Category (optional)"
            value={categoryId}
            onChange={setCategoryId}
            clearable
            data={categoryOptions(kind)}
            placeholder="None"
          />
          <Select
            label="Store (optional)"
            value={payeeId}
            onChange={setPayeeId}
            clearable
            data={payees.map((p) => ({ value: p.id, label: p.scope === 'private' ? `${p.name} (private)` : p.name }))}
            placeholder="None"
          />
          <TextInput label="Description" value={description} onChange={(e) => setDescription(e.currentTarget.value)} />
        </SimpleGrid>
        <Group grow>
          <Button onClick={() => void submitCreate()} disabled={queueBlocked} data-testid="create-transaction-btn">
            Add transaction
          </Button>
        </Group>

        {editing && (
          <Card withBorder padding="sm" data-testid="txn-edit-form">
            <Stack gap="xs">
              <Text size="sm" fw={600}>
                Edit transaction · {editing.accountName} · revision {editing.revision}
              </Text>
              <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }}>
                <SegmentedControl
                  value={editKind}
                  onChange={setEditKind}
                  data={[
                    { value: 'expense', label: 'Expense' },
                    { value: 'income', label: 'Income' },
                  ]}
                />
                <TextInput label="Amount (€)" value={editAmount} onChange={(e) => setEditAmount(e.currentTarget.value)} />
                <TextInput type="date" label="Date" value={editDate} onChange={(e) => setEditDate(e.currentTarget.value)} />
                <Select label="Category" value={editCategory} onChange={setEditCategory} clearable data={categoryOptions(editKind)} placeholder="None" />
                <Select label="Store" value={editPayee} onChange={setEditPayee} clearable data={payees.map((p) => ({ value: p.id, label: p.name }))} placeholder="None" />
                <TextInput label="Description" value={editDesc} onChange={(e) => setEditDesc(e.currentTarget.value)} />
              </SimpleGrid>
              <Group>
                <Button size="sm" onClick={() => void submitEdit()} disabled={queueBlocked} data-testid="txn-edit-save">Save changes</Button>
                <Button size="sm" variant="subtle" onClick={() => setEditing(null)}>Cancel</Button>
              </Group>
            </Stack>
          </Card>
        )}

        <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }}>
          <Select label="Filter account" value={fAccount} onChange={setFAccount} clearable data={accounts.map((a) => ({ value: a.id, label: a.name }))} placeholder="All accounts" />
          <Select label="Filter category" value={fCategory} onChange={setFCategory} clearable data={categories.map((c) => ({ value: c.id, label: c.name }))} placeholder="All categories" />
          <Select
            label="Filter type"
            value={fType}
            onChange={setFType}
            clearable
            data={[
              { value: 'income', label: 'Income' },
              { value: 'expense', label: 'Expense' },
              { value: 'transfer_leg', label: 'Transfers' },
            ]}
            placeholder="All types"
          />
          <TextInput type="date" label="From" value={fFrom} onChange={(e) => setFFrom(e.currentTarget.value)} />
          <TextInput type="date" label="To" value={fTo} onChange={(e) => setFTo(e.currentTarget.value)} />
        </SimpleGrid>

        {filtered.length === 0 ? (
          <Text size="sm" c="dimmed" data-testid="transactions-empty">No transactions match.</Text>
        ) : (
          <Table.ScrollContainer minWidth={320}>
          <Table>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Date</Table.Th>
                <Table.Th>Description</Table.Th>
                <Table.Th visibleFrom="sm">Account</Table.Th>
                <Table.Th>Amount</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {filtered.map((tx) => (
                <Table.Tr key={tx.id} data-testid="txn-item">
                  <Table.Td style={{ whiteSpace: 'nowrap' }}>{tx.transactionDate}</Table.Td>
                  <Table.Td>
                    {tx.description || tx.payeeName || tx.categoryName || '—'}{' '}
                    {/* type=transfer_leg reaches this client only when
                        the caller sees both legs (ADR 0010): single-leg
                        rows arrive as plain income/expense with no
                        counterpart fields, so no badge is rendered. */}
                    {tx.type === 'transfer_leg' && (
                      <Badge size="xs" variant="light">
                        {tx.counterpartAccountName
                          ? `Transfer · ${tx.amountMinor < 0 ? 'to' : 'from'} ${tx.counterpartAccountName}`
                          : 'Transfer'}
                      </Badge>
                    )}
                    {tx.voidedAt && <Badge size="xs" color="gray">Voided</Badge>}
                    {ctx.pendingRecordIds.has(tx.id) && (
                      <Badge size="xs" color="yellow" data-testid="txn-pending-badge">Pending sync</Badge>
                    )}
                  </Table.Td>
                  <Table.Td visibleFrom="sm">{tx.accountName}</Table.Td>
                  <Table.Td c={tx.amountMinor < 0 ? 'red' : 'green'} fw={600} style={{ whiteSpace: 'nowrap' }}>
                    {formatMinor(tx.amountMinor, tx.currencyCode)}
                  </Table.Td>
                  <Table.Td>
                    <Group gap="xs" justify="flex-end">
                      {!tx.voidedAt && tx.type !== 'transfer_leg' && tx.type !== 'opening' && (
                        <Button size="compact-xs" variant="subtle" disabled={queueBlocked || ctx.pendingRecordIds.has(tx.id)} onClick={() => startEdit(tx)}>Edit</Button>
                      )}
                      {!tx.voidedAt && tx.type !== 'opening' && confirmVoid !== tx.id && (
                        <Button size="compact-xs" variant="subtle" color="red" disabled={queueBlocked || ctx.pendingRecordIds.has(tx.id)} onClick={() => setConfirmVoid(tx.id)}>Void</Button>
                      )}
                      {confirmVoid === tx.id && (
                        <>
                          <Button
                            size="compact-xs"
                            color="red"
                            onClick={() => {
                              try {
                                const op = ctx.runtime.queueVoidTransaction(
                                  tx,
                                  tx.type === 'transfer_leg' ? tx.counterpartTransactionId : undefined,
                                );
                                trackOp(
                                  ctx,
                                  op,
                                  {
                                    queued: 'Void saved on this device — waiting to sync.',
                                    synced: 'Transaction voided.',
                                  },
                                  () => setConfirmVoid(null),
                                );
                              } catch (e) {
                                ctx.fail(errText(e));
                              }
                            }}
                          >
                            Confirm void
                          </Button>
                          <Button size="compact-xs" variant="subtle" onClick={() => setConfirmVoid(null)}>Keep</Button>
                        </>
                      )}
                    </Group>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
          </Table.ScrollContainer>
        )}
        <Text size="xs" c="dimmed" data-testid="txn-working-set-note">
          Showing the latest {FINANCE_TXN_WORKING_SET} movements you can see.
          {(ctx.runtime.hasMoreTransactions() || transactions.length >= FINANCE_TXN_WORKING_SET) &&
            ' Older transactions are not available offline — connect to see earlier history.'}
        </Text>
      </Stack>
    </Card>
  );
}

// --------------------------------------------------------------- transfers

function TransferSection({ ctx }: { ctx: PanelCtx }) {
  const accLive = useLiveQuery((q) => q.from({ accounts: ctx.runtime.accounts }));
  const accounts = [...accLive.data]
    .filter((a) => !a.archivedAt)
    .sort((a, b) => {
      if (a.visibility !== b.visibility) return a.visibility === 'shared' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  const [fromId, setFromId] = useState<string | null>(null);
  const [toId, setToId] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayLocalDate);
  const [description, setDescription] = useState('');

  const submit = () => {
    const fromAcct = accounts.find((a) => a.id === (fromId ?? accounts[0]?.id));
    const toAcct = accounts.find((a) => a.id === (toId ?? accounts[1]?.id));
    if (!fromAcct || !toAcct) {
      ctx.fail('Choose source and destination accounts.');
      return;
    }
    if (fromAcct.id === toAcct.id) {
      ctx.fail('Source and destination must be different accounts.');
      return;
    }
    let magnitude: number;
    try {
      magnitude = parseAmountToMinor(amount);
    } catch (e) {
      ctx.fail(errText(e));
      return;
    }
    if (magnitude <= 0) {
      ctx.fail('Transfer amount must be positive.');
      return;
    }
    const now = new Date().toISOString();
    const transferId = randomKey();
    const fromLegId = randomKey();
    const toLegId = randomKey();
    const desc = description.trim();
    // One outbox transaction carries both optimistic legs; the server
    // creates the atomic transfer in a single POST (ADR 0011 D1).
    const fromLeg: FinanceTransaction = {
      id: fromLegId,
      accountId: fromAcct.id,
      accountName: fromAcct.name,
      accountVisibility: fromAcct.visibility,
      type: 'transfer_leg',
      amountMinor: -magnitude,
      currencyCode: fromAcct.currencyCode,
      transactionDate: date,
      description: desc,
      transferId,
      counterpartAccountId: toAcct.id,
      counterpartAccountName: toAcct.name,
      counterpartTransactionId: toLegId,
      createdBy: ctx.userId,
      updatedBy: ctx.userId,
      createdAt: now,
      updatedAt: now,
      revision: 1,
    };
    const toLeg: FinanceTransaction = {
      ...fromLeg,
      id: toLegId,
      accountId: toAcct.id,
      accountName: toAcct.name,
      accountVisibility: toAcct.visibility,
      amountMinor: magnitude,
      currencyCode: toAcct.currencyCode,
      counterpartAccountId: fromAcct.id,
      counterpartAccountName: fromAcct.name,
      counterpartTransactionId: fromLegId,
    };
    try {
      const op = ctx.runtime.queueCreateTransfer(fromLeg, toLeg);
      trackOp(
        ctx,
        op,
        {
          queued: 'Transfer saved on this device — waiting to sync.',
          synced: 'Transfer recorded.',
        },
        () => {
          setAmount((cur) => (cur === amount ? '' : cur));
          setDescription((cur) => (cur === description ? '' : cur));
        },
      );
    } catch (e) {
      ctx.fail(errText(e));
    }
  };

  const options = accounts.map((a) => ({ value: a.id, label: `${a.name} (${a.visibility})` }));
  return (
    <Card withBorder padding="md">
      <Stack gap="sm">
        <Text fw={600}>Transfer between accounts</Text>
        <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }}>
          <Select label="From" value={fromId ?? accounts[0]?.id ?? null} onChange={setFromId} data-testid="transfer-from" data={options} placeholder="Source" />
          <Select label="To" value={toId ?? accounts[1]?.id ?? null} onChange={setToId} data-testid="transfer-to" data={options} placeholder="Destination" />
          <TextInput label="Amount (€)" value={amount} onChange={(e) => setAmount(e.currentTarget.value)} data-testid="transfer-amount" />
          <TextInput type="date" label="Date" value={date} onChange={(e) => setDate(e.currentTarget.value)} />
          <TextInput label="Description (optional)" value={description} onChange={(e) => setDescription(e.currentTarget.value)} />
        </SimpleGrid>
        <Group grow>
          <Button onClick={() => void submit()} disabled={ctx.runtime.queueUnavailableReason() !== null} data-testid="create-transfer-btn">Record transfer</Button>
        </Group>
      </Stack>
    </Card>
  );
}

// ---------------------------------------------------------------- taxonomy

function TaxonomySection({ ctx }: { ctx: PanelCtx }) {
  const catLive = useLiveQuery((q) => q.from({ categories: ctx.runtime.categories }));
  const payLive = useLiveQuery((q) => q.from({ payees: ctx.runtime.payees }));
  const categories = [...catLive.data];
  const payees = [...payLive.data];

  const [catName, setCatName] = useState('');
  const [catKind, setCatKind] = useState<string>('expense');
  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  const [editCatName, setEditCatName] = useState('');
  const [editCatKind, setEditCatKind] = useState<string>('expense');
  const [payeeName, setPayeeName] = useState('');
  const [payeeScope, setPayeeScope] = useState<string>('shared');

  const kindOptions = [
    { value: 'expense', label: 'Expense' },
    { value: 'income', label: 'Income' },
    { value: 'both', label: 'Both' },
  ];

  return (
    <SimpleGrid cols={{ base: 1, sm: 2 }}>
      <Card withBorder padding="md">
        <Stack gap="xs">
          <Text fw={600}>Categories</Text>
          {categories.map((c) =>
            editingCatId === c.id ? (
              <Stack key={c.id} gap="xs" data-testid="category-item">
                <TextInput
                  size="xs"
                  value={editCatName}
                  onChange={(e) => setEditCatName(e.currentTarget.value)}
                  aria-label="Category name"
                  data-testid="edit-category-name"
                />
                <Select
                  size="xs"
                  value={editCatKind}
                  onChange={(v) => setEditCatKind(v ?? 'expense')}
                  data={kindOptions}
                  aria-label="Category kind"
                  data-testid="edit-category-kind"
                />
                <Group gap="xs">
                  <Button
                    size="compact-sm"
                    disabled={!editCatName.trim()}
                    onClick={() =>
                      void run(
                        ctx,
                        () =>
                          updateCategory(c.id, {
                            name: editCatName.trim(),
                            kind: editCatKind as FinanceCategory['kind'],
                            expectedRevision: c.revision,
                          }),
                        'Category updated.',
                      ).then((ok) => ok && setEditingCatId(null))
                    }
                  >
                    Save
                  </Button>
                  <Button size="compact-sm" variant="subtle" onClick={() => setEditingCatId(null)}>
                    Cancel
                  </Button>
                </Group>
              </Stack>
            ) : (
              <Group key={c.id} justify="space-between" data-testid="category-item">
                <Group gap="xs">
                  <Text size="sm">{c.name}</Text>
                  <Badge size="xs" variant="light">{c.kind}</Badge>
                  {c.archivedAt && <Badge size="xs" color="gray">Archived</Badge>}
                </Group>
                <Group gap="xs">
                  <Button
                    size="compact-xs"
                    variant="subtle"
                    onClick={() => {
                      setEditingCatId(c.id);
                      setEditCatName(c.name);
                      setEditCatKind(c.kind);
                    }}
                  >
                    Edit
                  </Button>
                  {c.archivedAt ? (
                    <>
                      <Button
                        size="compact-xs"
                        variant="subtle"
                        onClick={() => void run(ctx, () => updateCategory(c.id, { archive: false, expectedRevision: c.revision }), 'Category unarchived.')}
                      >
                        Unarchive
                      </Button>
                      <Button
                        size="compact-xs"
                        variant="subtle"
                        color="red"
                        data-testid="delete-category-btn"
                        onClick={() => void run(ctx, () => deleteCategory(c.id, c.revision), 'Category deleted.')}
                      >
                        Delete
                      </Button>
                    </>
                  ) : (
                    <Button
                      size="compact-xs"
                      variant="subtle"
                      onClick={() => void run(ctx, () => updateCategory(c.id, { archive: true, expectedRevision: c.revision }), 'Category archived.')}
                    >
                      Archive
                    </Button>
                  )}
                </Group>
              </Group>
            ),
          )}
          <TextInput label="New category" value={catName} onChange={(e) => setCatName(e.currentTarget.value)} />
          <Select
            label="Kind"
            value={catKind}
            onChange={(v) => setCatKind(v ?? 'expense')}
            data={kindOptions}
          />
          <Button
            disabled={!catName.trim()}
            onClick={() =>
              void run(ctx, () => createCategory({ name: catName.trim(), kind: catKind as FinanceCategory['kind'] }), 'Category created.').then(
                (ok) => ok && setCatName(''),
              )
            }
          >
            Add category
          </Button>
        </Stack>
      </Card>

      <Card withBorder padding="md">
        <Stack gap="xs">
          <Text fw={600}>Stores</Text>
          {payees.map((p) => (
            <Group key={p.id} justify="space-between">
              <Group gap="xs">
                <Text size="sm">{p.name}</Text>
                <Badge size="xs" color={p.scope === 'shared' ? 'blue' : 'grape'}>{p.scope}</Badge>
                {p.archivedAt && <Badge size="xs" color="gray">Archived</Badge>}
              </Group>
              {!p.archivedAt && (
                <Button
                  size="compact-xs"
                  variant="subtle"
                  onClick={() => void run(ctx, () => updatePayee(p.id, { archive: true, expectedRevision: p.revision }), 'Store archived.')}
                >
                  Archive
                </Button>
              )}
            </Group>
          ))}
          <TextInput label="New store" value={payeeName} onChange={(e) => setPayeeName(e.currentTarget.value)} />
          <Select
            label="Visibility"
            value={payeeScope}
            onChange={(v) => setPayeeScope(v ?? 'shared')}
            data={[
              { value: 'shared', label: 'Shared' },
              { value: 'private', label: 'Private (only me)' },
            ]}
          />
          <Button
            disabled={!payeeName.trim()}
            onClick={() =>
              void run(
                ctx,
                () => createPayee({ name: payeeName.trim(), scope: payeeScope as 'shared' | 'private' }),
                'Store created.',
              ).then((ok) => ok && setPayeeName(''))
            }
          >
            Add store
          </Button>
        </Stack>
      </Card>
    </SimpleGrid>
  );
}
