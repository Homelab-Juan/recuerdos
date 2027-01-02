/**
 * Shared finance panel actions (extracted in redesign task 12):
 * the PanelCtx hook, mutation runners with truthful queue tracking
 * (ADR 0011), and the terminal-failure/conflict card. Used by the
 * legacy panel (accounts/taxonomy interim) and the routed pages.
 */
import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Group, Stack, Text } from '@mantine/core';
import {
  FinanceApiError,
  getTransaction,
  type FinanceTransaction,
} from './api';
import { formatMinor } from './money';
import {
  FinancePendingRecordError,
  FinanceQueueUnavailableError,
  type FinanceDiagnostics,
  type FinanceRuntime,
  type QueuedFinanceOp,
} from './store';
import { KIND_LABELS, type FinanceFailureRecord } from './outbox';

export function randomKey(): string {
  return crypto.randomUUID();
}

export function errText(e: unknown): string {
  if (e instanceof FinanceApiError) {
    if (e.code === 'record_conflict') {
      const cur = e.details?.currentRevision;
      return `This record changed since you loaded it${typeof cur === 'number' ? ` (now revision ${cur})` : ''}. Latest data has been reloaded — please review and try again.`;
    }
    return e.message;
  }
  if (e instanceof Error) return e.message;
  return 'That action could not be completed. Check your connection and try again.';
}

export interface PanelCtx {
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

export function usePanelActions(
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
export async function run(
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
export function trackOp(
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

export function describeRow(row: FinanceTransaction): string {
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
export function ConflictCard({ ctx, failure }: { ctx: PanelCtx; failure: FinanceFailureRecord }) {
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

