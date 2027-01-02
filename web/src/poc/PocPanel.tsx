import { useEffect, useState } from 'react';
import { Alert, Badge, Button, SegmentedControl, TextInput } from '@mantine/core';
import { useLiveQuery, type Collection } from '@tanstack/react-db';
import { initPoc, type PocDiagnostics, type PocNote, type PocRuntime } from './store';
import {
  POC_COLLECTION_ID,
  POC_SCHEMA_VERSION,
  pocDatabaseName,
  pocOutboxDbName,
} from './namespaces';

const PRINCIPALS = ['alice', 'bob'] as const;
export type PocPrincipal = (typeof PRINCIPALS)[number];

function NotesList({ collection }: { collection: Collection<PocNote, string> }) {
  const { data, isLoading, isLoadingError, isSyncError } = useLiveQuery((q) =>
    q.from({ notes: collection }),
  );
  const notes = [...data].sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  if (isLoading) return <p className="rz-loading">Loading notes…</p>;
  // Rows already present (restored or optimistic) stay visible even if a
  // load failed; the error is reported alongside, never instead of data.
  if (isLoadingError && notes.length === 0) {
    return (
      <p className="rz-panel-sub rz-error-text">
        Could not load notes (no restored copy available).
      </p>
    );
  }
  return (
    <div className="rz-stack rz-poc-notes">
      {(isSyncError || isLoadingError) && (
        <p className="rz-warn-line">
          Showing saved notes. Sync is having trouble (offline or server error).
        </p>
      )}
      {notes.length === 0 ? (
        <p className="rz-panel-sub">No notes yet.</p>
      ) : (
        <div className="rz-list" data-testid="poc-notes-list">
          {notes.map((note) => (
            <div className="rz-row" key={note.id} data-testid="poc-note-item">
              <span className="rz-poc-note-text">{note.text}</span>
              <span className="rz-row-meta">{note.createdAt}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function PocPanel() {
  const [principal, setPrincipal] = useState<PocPrincipal>('alice');
  const [runtime, setRuntime] = useState<PocRuntime | null>(null);
  const [initError, setInitError] = useState<string | null>(null);
  const [diagnostics, setDiagnostics] = useState<PocDiagnostics | null>(null);
  const [draft, setDraft] = useState('');
  const [outcome, setOutcome] = useState<string>('');

  useEffect(() => {
    let cancelled = false;
    let active: PocRuntime | null = null;
    setRuntime(null);
    setInitError(null);
    setDiagnostics(null);
    setOutcome('');
    initPoc(principal)
      .then((rt) => {
        if (cancelled) {
          void rt.dispose();
          return;
        }
        active = rt;
        setRuntime(rt);
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setInitError(
            error instanceof Error ? `${error.name}: ${error.message}` : String(error),
          );
        }
      });
    return () => {
      cancelled = true;
      if (active) void active.dispose();
    };
  }, [principal]);

  useEffect(() => {
    if (!runtime) return;
    const tick = () => setDiagnostics(runtime.diagnostics());
    tick();
    const id = window.setInterval(tick, 500);
    // Background pages throttle timers; refresh immediately on return.
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [runtime]);

  // A tab whose initial load straddled another tab's commit can stay stale
  // (OFFLINE_AND_SYNC §2 finding 8): refetch on reconnect / foreground
  // return bounds that window. Fire-and-forget, never awaited here.
  useEffect(() => {
    if (!runtime) return;
    const refetch = () => {
      void runtime.collection.utils.refetch({ throwOnError: false }).catch(() => undefined);
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') refetch();
    };
    window.addEventListener('online', refetch);
    window.addEventListener('focus', refetch);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('online', refetch);
      window.removeEventListener('focus', refetch);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [runtime]);

  const submit = () => {
    const text = draft.trim();
    if (!runtime || !text) return;
    const { settled } = runtime.addNote(text);
    setDraft('');
    setOutcome('Queued locally, waiting for server acknowledgement…');
    void settled.then(
      () => setOutcome('Server acknowledged (idempotent delivery settled).'),
      (error: unknown) =>
        setOutcome(
          `Delivery failed permanently: ${error instanceof Error ? error.message : String(error)}`,
        ),
    );
  };

  return (
    <section className="rz-panel" data-testid="poc-panel">
      <div className="rz-panel-head">
        <h2 className="rz-section-title">Slice 2 PoC: TanStack DB offline notes</h2>
        <Badge color="violet">disposable demo</Badge>
      </div>
      <p className="rz-panel-sub">
        Dev principal switcher (not authentication). Browser stores are scoped
        per principal; queued operations never replay under another principal.
      </p>

      <div className="rz-poc-controls">
        <SegmentedControl
          aria-label="PoC principal"
          value={principal}
          onChange={(v) => setPrincipal(v as PocPrincipal)}
          data={PRINCIPALS.map((p) => ({ value: p, label: p }))}
        />
      </div>

      {initError && (
        <Alert color="red" data-testid="poc-storage-error">
          Offline storage unavailable. Notes will NOT be saved durably. Open
          this PoC in a secure context with OPFS support. Detail: {initError}
        </Alert>
      )}

      {diagnostics && (
        <div className="rz-status-chips rz-poc-status" data-testid="poc-status">
          <Badge color={diagnostics.isOfflineEnabled ? 'green' : 'orange'}>
            outbox: {diagnostics.mode}
            {diagnostics.isOfflineEnabled ? '' : ' (online-only)'}
          </Badge>
          <Badge color={diagnostics.isLeader ? 'blue' : 'gray'}>
            {diagnostics.isLeader ? 'outbox leader' : 'outbox follower'}
          </Badge>
          <Badge color="gray" data-testid="poc-pending">
            pending: {diagnostics.pending}
          </Badge>
          <Badge color={diagnostics.online ? 'green' : 'red'}>
            {diagnostics.online ? 'online' : 'offline'}
          </Badge>
        </div>
      )}

      <div className="rz-poc-meta">
        <span>
          collection <code>{POC_COLLECTION_ID}</code> schema v{POC_SCHEMA_VERSION}
        </span>
        <span>
          OPFS <code>{pocDatabaseName(principal)}</code>
        </span>
        <span>
          outbox <code>{pocOutboxDbName(principal)}</code>
        </span>
      </div>

      <div className="rz-poc-composer">
        <TextInput
          data-testid="poc-note-input"
          label="New note"
          placeholder="Type a disposable note"
          value={draft}
          onChange={(e) => setDraft(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit();
          }}
          disabled={!runtime}
        />
        <Button data-testid="poc-add-btn" onClick={submit} disabled={!runtime || !draft.trim()}>
          Add offline-capable
        </Button>
      </div>
      {outcome && (
        <p className="rz-panel-sub rz-poc-outcome" data-testid="poc-outcome">
          {outcome}
        </p>
      )}

      {runtime ? (
        <NotesList collection={runtime.collection} />
      ) : (
        !initError && <p className="rz-loading">Opening per-principal stores…</p>
      )}
    </section>
  );
}
