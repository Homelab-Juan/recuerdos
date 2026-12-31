/**
 * useChat — the chat controller hook (M1b, ADR 0027 D6; M1c proposals;
 * ADR 0032 multi-conversation). Owns the panel open state, the
 * conversation lists (active + archived), the per-conversation state
 * (transcript, proposals, run lifecycle, honest errors — keyed so
 * switching NEVER mixes histories), the send flow (create-then-run with
 * a per-send Idempotency-Key), the run-event EventSource wiring with
 * the snapshot's strict-after resume cursor (ADR 0032 D6), the
 * conversation actions (new/select/rename/archive/restore/delete) and
 * the memory plane. Server-authoritative throughout (DESIGN §5.1 "no
 * offline chat claims"): plain React state + authedFetch + EventSource,
 * no TanStack DB, no outbox — a network failure renders as
 * *unavailable*, never as queued durability.
 *
 * Reload/switch bootstrap (ADR 0032 D6): ONE snapshot read per
 * conversation (conversation + messages + proposals + run + resume
 * cursor + transcript high-water) — no separate probes — then the SSE
 * subscription resumes strictly after the cursor; the runtime reducer's
 * watermark dedupes any replay. A disconnected browser only DETACHES
 * the observer: an active run continues server-side; switching back
 * re-attaches via a fresh snapshot (never a cancel).
 *
 * The per-principal last-selected hint lives in localStorage keyed by
 * the authenticated user id (an opaque conversation id — never a
 * transcript fragment); a stale hint falls through to the newest
 * active conversation, then the newest archived one.
 *
 * The hook lives in the authenticated shell (App), never inside the
 * panel: closing the panel does not kill an in-flight run's stream, and
 * reopening reloads the transcript from the server (the truth).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError } from '../auth/client';
import {
  acknowledgeWarnings as apiAcknowledgeWarnings,
  approveMemory as apiApproveMemory,
  cancelRun as apiCancelRun,
  chatErrorFrom,
  createConversation,
  deleteConversation as apiDeleteConversation,
  deleteMemory as apiDeleteMemory,
  getConversation,
  getConversationSnapshot,
  listConversations,
  listMemory as apiListMemory,
  listMessages,
  listProposals,
  renameConversation as apiRenameConversation,
  rejectMemory as apiRejectMemory,
  resolveProposal as apiResolveProposal,
  runEventsUrl,
  setConversationArchived,
  startRun as apiStartRun,
  type AiConversation,
  type AiMessage,
  type AiProposal,
  type AiProposalStop,
} from './api';
import {
  clearConversationHint,
  isArchived,
  pickInitialConversation,
  readConversationHint,
  removeConversation,
  splitConversations,
  upsertConversation,
  writeConversationHint,
} from './conversations';
import { toMemoryItems, type MemoryItem } from './memory';
import {
  applyRunEvent,
  applyWarningsAck,
  beginRun,
  cursorSeq,
  initialChatState,
  isRunActive,
  isSnapshotRunActive,
  isTerminalRunEventType,
  markReconnecting,
  markStreamDown,
  parseRunEventFrame,
  runStateFromSnapshotRun,
  type ChatErrorKind,
  type ChatRunState,
} from './runtime';

/** Every SSE event type the harness emits (harness.go's vocabulary):
 *  the run lifecycle (M1b) plus the M4 safety plane's pre-screen
 *  events (ADR 0029 D3 — run.prescreen ids marker, one run.hard_stop
 *  per fired rule, the run's warnings). */
const RUN_EVENT_TYPES: readonly string[] = [
  'run.started',
  'message.delta',
  'tool_call_started',
  'tool_call_result',
  'run.finished',
  'run.failed',
  'run.cancelled',
  'run.retracted',
  'run.interrupted',
  'run.prescreen',
  'run.hard_stop',
  'run.warnings',
];

export type HistoryStatus = 'loading' | 'ready' | 'error';

export interface SendError {
  kind: ChatErrorKind;
  message: string;
}

/** ONE conversation's client state — keyed by conversation id so
 *  switching never mixes histories. `status` is the snapshot's own
 *  load state (a stale response never clobbers a newer one: per-
 *  conversation generation counters guard every write). */
interface ConvState {
  messages: AiMessage[];
  proposals: AiProposal[];
  run: ChatRunState;
  status: HistoryStatus;
  sendError: SendError | null;
  resolving: boolean;
  resolveError: SendError | null;
  proposalStop: AiProposalStop | null;
}

function emptyConvState(): ConvState {
  return {
    messages: [],
    proposals: [],
    run: initialChatState(),
    status: 'loading',
    sendError: null,
    resolving: false,
    resolveError: null,
    proposalStop: null,
  };
}

/** The conversation lists as ONE state object (the switcher's two
 *  sections always move together — archive/restore/delete/upsert are
 *  section swaps): every write is a FUNCTIONAL update, so a snapshot
 *  landing in the same tick as a list load never clobbers it. */
interface ConvLists {
  active: AiConversation[];
  archived: AiConversation[];
}

export interface ChatController {
  /** Panel visibility (the Drawer open state). */
  opened: boolean;
  openPanel: () => void;
  closePanel: () => void;
  /** The conversation lists (the server's order: newest first). */
  conversations: AiConversation[];
  archivedConversations: AiConversation[];
  /** The bound conversation's list row (null = none bound / not listed
   *  yet — the snapshot load upserts it). */
  currentConversation: AiConversation | null;
  /** A conversation list action (new/rename/archive/restore/delete)
   *  is in flight. */
  listBusy: boolean;
  /** A list action failed (the server's honest message). */
  conversationsError: SendError | null;
  dismissConversationsError: () => void;
  /** Increments on every New chat request — INCLUDING the reuse of an
   *  already-empty current conversation (the panel clears its draft on
   *  the change; no litter of empty conversations). */
  newChatNonce: number;
  /** New chat: an explicit empty conversation (or the reuse of an
   *  empty current one), selected immediately. */
  newConversation: () => Promise<void>;
  /** Bind the panel to one conversation: its snapshot loads (the one
   *  consistent read) and an active run re-attaches strictly after the
   *  cursor. The previous conversation's observer detaches — its run
   *  continues server-side (never cancelled). */
  selectConversation: (id: string) => void;
  renameConversation: (id: string, title: string) => Promise<void>;
  /** Archive is reversible metadata: an active run of the archived
   *  conversation keeps streaming to completion (ADR 0032 D1). */
  archiveConversation: (id: string) => Promise<void>;
  restoreConversation: (id: string) => Promise<void>;
  /** Delete one conversation (the deletion table's conversation row);
   *  the bound one rebinds to the next visible conversation (or none).
   *  The confirmed memories survive (principal-scoped). */
  deleteConversation: (id?: string) => Promise<void>;
  /** The bound conversation's transcript (server truth; empty until a
   *  load succeeds). */
  messages: AiMessage[];
  historyStatus: HistoryStatus;
  /** The conversation the panel is bound to (null = none exists yet). */
  conversationId: string | null;
  /** Reload conversations + the bound transcript. */
  retryHistory: () => void;
  /** The run lifecycle state machine (runtime.ts). */
  run: ChatRunState;
  /** A run is active: composer disabled, cancel available. */
  active: boolean;
  /** A send POST is in flight. */
  sending: boolean;
  sendError: SendError | null;
  dismissSendError: () => void;
  /**
   * Send one user turn: create the conversation on first send, then
   * start the run with a fresh Idempotency-Key. Resolves true when the
   * run was admitted (the caller may clear its draft).
   */
  send: (content: string) => Promise<boolean>;
  /** Cancel the active run; the run.cancelled event settles the phase. */
  cancel: () => void;
  /** Re-subscribe after a fatal stream loss (the replay dedupes). */
  retryStream: () => void;
  /**
   * The M4 acknowledgment gate (ADR 0029 D3): payload-free POST to
   * the run's acknowledge-warnings route. Idempotent BY STATE — the
   * server's answer stamps warnings_acknowledged_at onto the run
   * state (REST, never a stream event), unblocking the run's write
   * proposals server-side. A failed ack renders honestly.
   */
  ackWarnings: () => Promise<void>;
  /** An ack POST is in flight. */
  ackBusy: boolean;
  ackError: SendError | null;
  dismissAckError: () => void;
  /**
   * The bound conversation's write proposals (newest first; M1c).
   * Loaded with the transcript (the snapshot) and refreshed after each
   * terminal run — proposal state is a first-class artifact of the
   * conversation, never a run event (API_CONTRACT §3.7). Review stays
   * accessible in an archived conversation's read view (ADR 0032 D1).
   */
  proposals: AiProposal[];
  /** A resolve POST is in flight. */
  resolving: boolean;
  resolveError: SendError | null;
  dismissResolveError: () => void;
  /**
   * The last resolve's early stop: the write that stopped the settle
   * and the honest message it carried (the proposal stayed decidable).
   * Cleared on the next decision.
   */
  proposalStop: AiProposalStop | null;
  /**
   * Settle one proposal's decision. The controller generates a FRESH
   * Idempotency-Key per click: the server replays same-key + same-
   * payload once, so a lost response never double-settles.
   */
  resolveProposal: (proposalId: string, accepted: string[], rejected: string[]) => Promise<void>;
  /**
   * The reviewable memory (ADR 0028 M3; principal-scoped, NOT
   * conversation-scoped). The server's order is the contract (pending
   * first, recorded_at DESC, id ASC); the client splits it via
   * memory.ts, never re-sorts it. Loaded on panel open and refreshed
   * after a resolve (an accepted capture_memory creates a pending
   * item) and after every memory action.
   */
  memory: MemoryItem[];
  /** A memory action is in flight. */
  memoryBusy: boolean;
  memoryError: SendError | null;
  dismissMemoryError: () => void;
  /** Approve a pending capture: the server creates the asserted
   *  user-declared revision (a fresh Idempotency-Key per click). */
  approveMemory: (id: string) => Promise<void>;
  /** Reject terminally (over pending or live — a conflict resolves by
   *  rejecting one row; nothing is silently overwritten). */
  rejectMemory: (id: string) => Promise<void>;
  /** Delete one memory item (the deletion table's memory row). */
  deleteMemoryItem: (id: string) => Promise<void>;
}

export function useChat(onSessionExpired?: (reason: string) => void, userId?: string): ChatController {
  const [opened, setOpened] = useState(false);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [convStates, setConvStates] = useState<Record<string, ConvState>>({});
  const [convs, setConvs] = useState<ConvLists>({ active: [], archived: [] });
  const [listStatus, setListStatus] = useState<HistoryStatus>('ready');
  const [listBusy, setListBusy] = useState(false);
  const [conversationsError, setConversationsError] = useState<SendError | null>(null);
  const [newChatNonce, setNewChatNonce] = useState(0);
  const [sending, setSending] = useState(false);
  // M4 acknowledgment gate (ADR 0029 D3): the ack's busy/error states
  // (the server is the authority on the stamp; a failed ack renders
  // honestly — never an optimistic "acknowledged").
  const [ackBusy, setAckBusy] = useState(false);
  const [ackError, setAckError] = useState<SendError | null>(null);
  // M3 memory (ADR 0028): the reviewable memory list + the actions'
  // honest states (server-authoritative; no offline claims).
  const [memory, setMemory] = useState<MemoryItem[]>([]);
  const [memoryBusy, setMemoryBusy] = useState(false);
  const [memoryError, setMemoryError] = useState<SendError | null>(null);

  const esRef = useRef<EventSource | null>(null);
  const runIdRef = useRef<string | null>(null);
  // The ack target (M4): the LAST admitted run's id of the bound
  // conversation (a snapshot or a send stamps it; a conversation switch
  // re-stamps it from that conversation's snapshot). The acknowledgment
  // stays meaningful after the run goes terminal (the notices keep
  // their record), so it is never nulled by terminal events — runIdRef
  // is (cancel/retryStream only serve the ACTIVE run).
  const lastRunIdRef = useRef<string | null>(null);
  const conversationIdRef = useRef<string | null>(null);
  // The last received SSE frame's wire id ("<runID>:<seq>"): the
  // strict-after cursor of a re-subscribe (retryStream). The runtime
  // reducer's watermark dedupes the replay.
  const cursorRef = useRef<string | null>(null);
  // Per-conversation load generations: a stale load/refresh never
  // clobbers a newer one (snapshot loads BUMP the counter; transcript/
  // proposal refreshes PEEK it — any newer bump, e.g. a re-open's
  // snapshot, invalidates them both).
  const loadCounterRef = useRef(0);
  const loadGensRef = useRef<Record<string, number>>({});
  const listGenRef = useRef(0);
  // Memory loads carry their own generation (a principal-scoped list
  // refreshes on its own cadence — panel open, resolves, memory
  // actions).
  const memoryGenRef = useRef(0);
  // State mirrors for the callbacks (stable closures read the current
  // lists/states without re-subscribing to every render). The mirrors
  // are READS only — every WRITE goes through the functional updater,
  // so a same-tick list change is never lost.
  const convStatesRef = useRef(convStates);
  const convsRef = useRef(convs);
  useEffect(() => {
    convStatesRef.current = convStates;
  }, [convStates]);
  useEffect(() => {
    convsRef.current = convs;
  }, [convs]);
  const userIdRef = useRef(userId);
  useEffect(() => {
    userIdRef.current = userId;
  }, [userId]);
  const onSessionExpiredRef = useRef(onSessionExpired);
  useEffect(() => {
    onSessionExpiredRef.current = onSessionExpired;
  }, [onSessionExpired]);

  const bumpLoadGen = (id: string): number => {
    const gen = ++loadCounterRef.current;
    loadGensRef.current[id] = gen;
    return gen;
  };
  const peekLoadGen = (id: string): number => loadGensRef.current[id] ?? 0;
  // The same default as peekLoadGen: a conversation that never had a
  // snapshot load (the first send creates it) still accepts its own
  // terminal refreshes — any BUMP (a snapshot, a re-open) invalidates.
  const isCurrentLoad = (id: string, gen: number): boolean =>
    (loadGensRef.current[id] ?? 0) === gen;

  /** Write one conversation's keyed state (a patch or a pure reducer
   *  over the previous state — a missing entry starts from the honest
   *  empty state). */
  const updateConv = useCallback((id: string, patch: Partial<ConvState> | ((prev: ConvState) => ConvState)) => {
    setConvStates((prev) => {
      const base = prev[id] ?? emptyConvState();
      const next = typeof patch === 'function' ? patch(base) : { ...base, ...patch };
      return { ...prev, [id]: next };
    });
  }, []);

  /** Map any failure onto its honest UI shape (401 also kicks the shell). */
  const mapError = useCallback((e: unknown): SendError => {
    if (e instanceof ApiError && e.status === 401) {
      onSessionExpiredRef.current?.('Your session has expired or was revoked. Please log in again.');
      return { kind: 'unauthenticated', message: e.message };
    }
    return chatErrorFrom(e);
  }, []);

  const closeStream = useCallback(() => {
    esRef.current?.close();
    esRef.current = null;
  }, []);

  /** Re-pull one conversation's transcript (the server is the only
   *  authority). Generation-guarded: a newer snapshot for the same
   *  conversation (a re-open, a switch back) wins over a late refresh. */
  const refreshConversationMessages = useCallback(
    async (convId: string) => {
      const gen = peekLoadGen(convId);
      try {
        const msgs = await listMessages(convId);
        if (isCurrentLoad(convId, gen)) {
          updateConv(convId, (prev) => ({ ...prev, messages: msgs }));
        }
      } catch {
        /* a failed refresh never clobbers the transcript already on screen */
      }
    },
    [updateConv],
  );

  /** Re-pull one conversation's write proposals (the server is the only
   *  authority; same generation guard as the transcript refresh). */
  const refreshConversationProposals = useCallback(
    async (convId: string) => {
      const gen = peekLoadGen(convId);
      try {
        const props = await listProposals(convId);
        if (isCurrentLoad(convId, gen)) {
          updateConv(convId, (prev) => ({ ...prev, proposals: props }));
        }
      } catch {
        /* a failed refresh never clobbers the proposals already on screen */
      }
    },
    [updateConv],
  );

  /** Re-pull one conversation's LIST ROW (the server stamps the
   *  deterministic first-message title at run admission — a send
   *  created the row untitled, so the admission/terminal refreshes it;
   *  a failed row refresh never clobbers the lists). */
  const refreshConversationRow = useCallback(async (convId: string) => {
    try {
      const conv = await getConversation(convId);
      setConvs((prev) => upsertConversation(prev.active, prev.archived, conv));
    } catch {
      /* a failed row refresh never clobbers the lists already on screen */
    }
  }, []);

  /** Re-pull the reviewable memory (the server is the only authority).
    Its own generation counter: the list is principal-scoped and
   *  refreshes on its own cadence — a stale load never clobbers a
   *  newer one, and a failed refresh never clobbers what is on screen. */
  const refreshMemory = useCallback(async () => {
    const gen = ++memoryGenRef.current;
    try {
      const wire = await apiListMemory();
      if (gen === memoryGenRef.current) setMemory(toMemoryItems(wire));
    } catch {
      /* a failed refresh never clobbers the memory already on screen */
    }
  }, []);

  /**
   * Subscribe to one run's durable event stream for one conversation.
   * The INITIAL connection carries the snapshot's resume cursor as
   * ?after= (strictly-after; ADR 0032 D6) — automatic reconnects use
   * the standard Last-Event-ID header. The server replays from the
   * cursor and tails until a terminal event; the client closes on the
   * four true terminal types (run.retracted is NOT terminal — its
   * follow-up run.failed("retracted") must arrive). The reducer's
   * watermark dedupes any replayed frame. A dropped connection
   * auto-retries (reconnecting); a fatal one marks the stream honestly
   * unavailable. The observer is keyed to `convId`: terminal events
   * refresh THAT conversation's transcript/proposals even if the panel
   * moved on (the keyed write never clobbers another's).
   */
  const subscribe = useCallback(
    (runId: string, convId: string, after?: string | null) => {
      closeStream();
      const es = new EventSource(runEventsUrl(runId, after));
      esRef.current = es;
      const onEvent = (type: string) => (e: Event) => {
        const msg = e as MessageEvent<string>;
        const parsed = parseRunEventFrame({
          lastEventId: msg.lastEventId,
          type: msg.type,
          data: msg.data,
        });
        if (!parsed) return; // a malformed frame is tolerated, never fatal
        // The last applied frame's wire id: the strict-after cursor of
        // any re-subscribe (retryStream).
        cursorRef.current = msg.lastEventId;
        updateConv(convId, (prev) => ({ ...prev, run: applyRunEvent(prev.run, parsed) }));
        if (isTerminalRunEventType(type)) {
          closeStream();
          runIdRef.current = null;
          // The terminal event committed (or discarded) the turn: reload
          // the authoritative transcript (citations, invalidation stamps)
          // AND the conversation's write proposals — a committed run may
          // have captured one, a retraction marks the run's proposals
          // stale (API_CONTRACT §3.7; DESIGN §5.1). On a committed run
          // the draft bubble yields to the transcript the moment the
          // reload lands — the same text never renders twice. A
          // retracted/cancelled run keeps its draft visible
          // (marked/partial): it was never committed to the transcript.
          void refreshConversationMessages(convId).then(() => {
            updateConv(convId, (prev) =>
              prev.run.committed
                ? { ...prev, run: { ...prev.run, streamedText: '' } }
                : prev,
            );
          });
          void refreshConversationProposals(convId);
          // The terminal event moved the row's updated_at (and the first
          // run stamped its auto-title): re-pull the LIST ROW so the
          // switcher reflects the server's truth (a failed refresh never
          // clobbers the lists already on screen).
          void refreshConversationRow(convId);
          if (type === 'run.finished') {
            // The M7 review arrives in the BACKGROUND (a committed run
            // delegates its proposal's second opinion to the review
            // queue — ADR 0027 D6): the immediate refresh above may
            // race the worker, so ONE bounded delayed refresh surfaces
            // the record when it lands — no user action required.
            window.setTimeout(() => {
              void refreshConversationProposals(convId);
            }, 1200);
          }
        }
      };
      for (const type of RUN_EVENT_TYPES) es.addEventListener(type, onEvent(type));
      es.onerror = () => {
        if (es.readyState === EventSource.CLOSED) {
          updateConv(convId, (prev) => ({ ...prev, run: markStreamDown(prev.run) }));
        } else {
          updateConv(convId, (prev) => ({ ...prev, run: markReconnecting(prev.run) }));
        }
      };
    },
    [closeStream, refreshConversationMessages, refreshConversationProposals, refreshConversationRow, updateConv],
  );

  /**
   * The ONE consistent read per conversation (ADR 0032 D6): conversation
   * + messages + proposals + run + resume cursor + transcript
   * high-water from one snapshot — then, when the snapshot's run is
   * still live server-side, the SSE subscription re-attaches strictly
   * after its cursor (the reducer's watermark dedupes the replay; an
   * event between snapshot and subscription is neither missed nor
   * applied twice). The run state derives honestly from the record: a
   * committed run's answer is the transcript's, an interrupted one
   * never pretends to be complete.
   */
  const loadSnapshot = useCallback(
    async (id: string) => {
      const gen = bumpLoadGen(id);
      updateConv(id, (prev) => ({ ...prev, status: 'loading' }));
      try {
        const snap = await getConversationSnapshot(id);
        if (!isCurrentLoad(id, gen)) return;
        const resumeSeq = cursorSeq(snap.last_event_id) ?? snap.run?.last_seq ?? 0;
        const runState = runStateFromSnapshotRun(snap.run, resumeSeq);
        updateConv(id, {
          messages: snap.messages ?? [],
          proposals: snap.proposals ?? [],
          run: runState,
          status: 'ready',
          sendError: null,
          resolveError: null,
          proposalStop: null,
        });
        // The snapshot's conversation row is the truth on title/archive:
        // upsert it into the lists (functional — a same-tick list load
        // is never clobbered; the server's order is the contract).
        setConvs((prev) => upsertConversation(prev.active, prev.archived, snap.conversation));
        lastRunIdRef.current = snap.run?.id ?? null;
        if (isSnapshotRunActive(snap.run)) {
          runIdRef.current = snap.run?.id ?? null;
          cursorRef.current = snap.last_event_id ?? null;
          subscribe(snap.run?.id ?? '', id, snap.last_event_id ?? undefined);
        } else {
          runIdRef.current = null;
          cursorRef.current = snap.last_event_id ?? null;
        }
      } catch (e) {
        if (isCurrentLoad(id, gen)) {
          updateConv(id, (prev) => ({ ...prev, status: 'error' }));
          mapError(e);
        }
      }
    },
    [mapError, subscribe, updateConv],
  );

  /** Bind the panel to one conversation (the switcher's select): the
   *  previous conversation's observer DETACHES (its run continues
   *  server-side — never cancelled); the new one's snapshot loads and
   *  re-attaches when its run is live. The hint follows the selection
   *  (per-principal; an opaque id, never a transcript fragment). */
  const selectConversation = useCallback(
    (id: string) => {
      if (id === conversationIdRef.current) return; // re-clicking the bound row: no-op
      conversationIdRef.current = id;
      setConversationId(id);
      writeConversationHint(userIdRef.current, id);
      closeStream();
      runIdRef.current = null;
      cursorRef.current = null;
      void loadSnapshot(id);
    },
    [closeStream, loadSnapshot],
  );

  /**
   * Bootstrap / retry (panel open): the conversation lists load, then
   * the selection rule picks the conversation — the per-principal hint
   * when its conversation is still visible, else the newest active,
   * else the newest archived — and the ONE snapshot read loads it. An
   * already-bound visible conversation keeps its selection across a
   * retry/re-open (fresh truth, re-attached stream). No conversations:
   * the honest empty state (a send creates the first one).
   */
  const loadHistory = useCallback(async () => {
    const gen = ++listGenRef.current;
    setListStatus('loading');
    try {
      // The memory rides with the panel open (principal-scoped — it is
      // NOT conversation-scoped and survives conversation deletion).
      void refreshMemory();
      const wire = await listConversations('all');
      if (gen !== listGenRef.current) return;
      const lists = splitConversations(wire);
      setConvs(lists);
      setListStatus('ready');
      const current = conversationIdRef.current;
      const visible = [...lists.active, ...lists.archived];
      const target =
        current !== null && visible.some((c) => c.id === current)
          ? current
          : pickInitialConversation(lists.active, lists.archived, readConversationHint(userIdRef.current))?.id ?? null;
      if (target === null) {
        conversationIdRef.current = null;
        setConversationId(null);
        clearConversationHint(userIdRef.current);
        return;
      }
      if (target !== current) {
        conversationIdRef.current = target;
        setConversationId(target);
        writeConversationHint(userIdRef.current, target);
        closeStream();
        runIdRef.current = null;
        cursorRef.current = null;
      }
      void loadSnapshot(target);
    } catch (e) {
      if (gen === listGenRef.current) {
        setListStatus('error');
        mapError(e);
      }
    }
  }, [closeStream, loadSnapshot, mapError, refreshMemory]);

  const openPanel = useCallback(() => {
    setOpened(true);
    void loadHistory();
  }, [loadHistory]);

  const closePanel = useCallback(() => {
    setOpened(false);
  }, []);

  /**
   * New chat (ADR 0032 D1): an explicit empty conversation — UNLESS the
   * bound conversation is already an empty active one (then it is
   * reused and the nonce still clears the draft; no litter of empty
   * conversations). The new conversation is selected immediately: its
   * (empty) snapshot loads and the composer is ready.
   */
  const newConversation = useCallback(async () => {
    const cur = conversationIdRef.current;
    const curState = cur !== null ? convStatesRef.current[cur] : undefined;
    const curConv =
      cur !== null
        ? convsRef.current.active.find((c) => c.id === cur) ??
          convsRef.current.archived.find((c) => c.id === cur)
        : undefined;
    if (
      cur !== null &&
      curConv !== undefined &&
      !isArchived(curConv) &&
      curState !== undefined &&
      curState.messages.length === 0 &&
      curState.run.runId === null
    ) {
      setNewChatNonce((n) => n + 1); // reuse: the draft still clears
      return;
    }
    if (listBusy) return;
    setListBusy(true);
    setConversationsError(null);
    try {
      const conv = await createConversation(); // an explicit empty conversation
      setConvs((prev) => upsertConversation(prev.active, prev.archived, conv));
      conversationIdRef.current = conv.id;
      setConversationId(conv.id);
      writeConversationHint(userIdRef.current, conv.id);
      closeStream();
      runIdRef.current = null;
      cursorRef.current = null;
      setNewChatNonce((n) => n + 1);
      void loadSnapshot(conv.id);
    } catch (e) {
      setConversationsError(mapError(e));
    } finally {
      setListBusy(false);
    }
  }, [closeStream, listBusy, loadSnapshot, mapError]);

  /** Rename: the PATCH answer replaces the row (the server's title —
   *  an explicit rename overrides the deterministic excerpt). */
  const renameConversationAction = useCallback(
    async (id: string, title: string) => {
      if (listBusy) return;
      setListBusy(true);
      setConversationsError(null);
      try {
        const updated = await apiRenameConversation(id, title);
        setConvs((prev) => upsertConversation(prev.active, prev.archived, updated));
      } catch (e) {
        setConversationsError(mapError(e));
      } finally {
        setListBusy(false);
      }
    },
    [listBusy, mapError],
  );

  /** Archive/restore: reversible metadata (ADR 0032 D1). An active run
   *  of the archived conversation is NOT cancelled — its completion
   *  keeps streaming to the (keyed) run state; the read view stays
   *  readable, proposal review included. */
  const setArchivedAction = useCallback(
    async (id: string, archived: boolean) => {
      if (listBusy) return;
      setListBusy(true);
      setConversationsError(null);
      try {
        const updated = await setConversationArchived(id, archived);
        setConvs((prev) => upsertConversation(prev.active, prev.archived, updated));
      } catch (e) {
        setConversationsError(mapError(e));
      } finally {
        setListBusy(false);
      }
    },
    [listBusy, mapError],
  );

  /** Delete one conversation (the deletion table's conversation row):
   *  payload purges, sole-origin pending proposal discard, memory
   *  provenance detach — the confirmed memories survive. The bound
   *  conversation rebinds to the next visible one (the selection rule
   *  without a hint) or to the honest empty state. */
  const deleteConversationAction = useCallback(async (id?: string) => {
    const target = id ?? conversationIdRef.current;
    if (target === null || listBusy) return;
    setListBusy(true);
    setConversationsError(null);
    try {
      await apiDeleteConversation(target);
      const lists = removeConversation(convsRef.current.active, convsRef.current.archived, target);
      setConvs(lists);
      setConvStates((prev) => {
        const next = { ...prev };
        delete next[target];
        return next;
      });
      if (target === conversationIdRef.current) {
        closeStream();
        runIdRef.current = null;
        lastRunIdRef.current = null;
        cursorRef.current = null;
        conversationIdRef.current = null;
        setConversationId(null);
        const next = pickInitialConversation(lists.active, lists.archived, null);
        if (next) {
          conversationIdRef.current = next.id;
          setConversationId(next.id);
          writeConversationHint(userIdRef.current, next.id);
          void loadSnapshot(next.id);
        } else {
          clearConversationHint(userIdRef.current);
        }
      }
    } catch (e) {
      setConversationsError(mapError(e));
    } finally {
      setListBusy(false);
    }
  }, [closeStream, listBusy, loadSnapshot, mapError]);

  const send = useCallback(
    async (content: string): Promise<boolean> => {
      const trimmed = content.trim();
      if (trimmed === '' || sending) return false;
      setSending(true);
      try {
        let convId = conversationIdRef.current;
        if (convId === null) {
          // The first send of a fresh bootstrap: the conversation is
          // created explicitly (the run start persists its message).
          const conv = await createConversation();
          convId = conv.id;
          conversationIdRef.current = convId;
          setConversationId(convId);
          setConvs((prev) => upsertConversation(prev.active, prev.archived, conv));
          writeConversationHint(userIdRef.current, convId);
          // The fresh conversation's state defaults to 'loading' and no
          // snapshot will ever load it (the run start itself persists the
          // first message) — resolve it here: the refreshes below own the
          // transcript, so the panel never wedges on a phantom loader.
          updateConv(convId, (prev) => ({ ...prev, status: 'ready' }));
        }
        const boundId = convId;
        // One key per user send: the POST is replay-safe (the server
        // dedupes key+content), so a lost response never double-admits.
        const idempotencyKey = crypto.randomUUID();
        const accepted = await apiStartRun(boundId, trimmed, idempotencyKey);
        // The admission stamped the deterministic first-message title
        // (and bumped updated_at): re-pull the LIST ROW so the switcher
        // reflects the server's truth immediately.
        void refreshConversationRow(boundId);
        runIdRef.current = accepted.id;
        lastRunIdRef.current = accepted.id;
        cursorRef.current = null;
        updateConv(boundId, (prev) => ({ ...prev, run: beginRun(accepted.id), sendError: null }));
        // The run start persisted the user message atomically.
        void refreshConversationMessages(boundId);
        subscribe(accepted.id, boundId, undefined);
        return true;
      } catch (e) {
        const err = mapError(e);
        const boundId = conversationIdRef.current;
        if (boundId !== null) updateConv(boundId, (prev) => ({ ...prev, sendError: err }));
        else setConversationsError(err);
        return false;
      } finally {
        setSending(false);
      }
    },
    [sending, mapError, refreshConversationMessages, refreshConversationRow, subscribe, updateConv],
  );

  const cancel = useCallback(() => {
    const id = runIdRef.current;
    if (!id) return;
    void apiCancelRun(id).catch((e: unknown) => {
      const convId = conversationIdRef.current;
      if (convId !== null) updateConv(convId, (prev) => ({ ...prev, sendError: mapError(e) }));
    });
    // The POST only acknowledges the cancel; the run.cancelled event
    // over the stream settles the phase truthfully.
  }, [mapError, updateConv]);

  const retryStream = useCallback(() => {
    const id = runIdRef.current;
    const convId = conversationIdRef.current;
    if (id === null || convId === null) return;
    updateConv(convId, (prev) => ({
      ...prev,
      run: { ...prev.run, streamUnavailable: false, reconnecting: true },
    }));
    // A fresh EventSource from the last applied cursor: the server
    // replays strictly after it, the watermark dedupes.
    subscribe(id, convId, cursorRef.current);
  }, [subscribe, updateConv]);

  /**
   * The M4 acknowledgment gate (ADR 0029 D3): a REST mutation, NOT a
   * stream event — the route's answer (the updated run) stamps
   * warnings_acknowledged_at onto the bound conversation's run state
   * via applyWarningsAck (a run mismatch never absorbs an older run's
   * ack). Idempotent by state on the server; the write gate reads the
   * same state, so an ack made while the run is active unblocks its
   * remaining writes.
   */
  const ackWarnings = useCallback(async () => {
    const id = lastRunIdRef.current;
    const convId = conversationIdRef.current;
    if (id === null || convId === null || ackBusy) return;
    setAckBusy(true);
    setAckError(null);
    try {
      const updated = await apiAcknowledgeWarnings(id);
      updateConv(convId, (prev) => ({
        ...prev,
        run: applyWarningsAck(prev.run, id, updated.warnings_acknowledged_at ?? null),
      }));
    } catch (e) {
      setAckError(mapError(e));
    } finally {
      setAckBusy(false);
    }
  }, [ackBusy, mapError, updateConv]);

  /**
   * Settle one proposal's decision (M1c): a FRESH Idempotency-Key per
   * click — the server replays same-key + same-payload once, so a lost
   * response never double-settles. The answer's proposal replaces the
   * list entry (the server is the authority on what stands); its early
   * stop — when execution stopped before every change was decided —
   * rides proposalStop for an honest line (the proposal stays
   * decidable). Review stays decidable in an archived conversation's
   * read view (ADR 0032 D1).
   */
  const resolveProposalAction = useCallback(
    async (proposalId: string, accepted: string[], rejected: string[]) => {
      const convId = conversationIdRef.current;
      if (convId === null) return;
      const prev = convStatesRef.current[convId];
      if (prev?.resolving) return;
      updateConv(convId, (s) => ({ ...s, resolving: true, resolveError: null, proposalStop: null }));
      try {
        const out = await apiResolveProposal(
          proposalId,
          accepted,
          rejected,
          crypto.randomUUID(),
        );
        updateConv(convId, (s) => ({
          ...s,
          proposals: s.proposals.map((p) => (p.id === out.proposal.id ? out.proposal : p)),
          resolving: false,
        }));
        if (out.stop) {
          updateConv(convId, (s) => ({ ...s, proposalStop: out.stop ?? null }));
        }
        // An accepted capture_memory created a pending memory item:
        // the review queue refreshes with the settle (the server is
        // the authority on what stands).
        void refreshMemory();
      } catch (e) {
        updateConv(convId, (s) => ({ ...s, resolving: false, resolveError: mapError(e) }));
      }
    },
    [mapError, refreshMemory, updateConv],
  );

  /** One memory action: busy + honest error states, then the list
    refreshes from the server (the decision's answer replaces the
   *  screen — never an optimistic edit). */
  const memoryAction = useCallback(
    async (fn: () => Promise<unknown>) => {
      if (memoryBusy) return;
      setMemoryBusy(true);
      setMemoryError(null);
      try {
        await fn();
        await refreshMemory();
      } catch (e) {
        setMemoryError(mapError(e));
      } finally {
        setMemoryBusy(false);
      }
    },
    [memoryBusy, mapError, refreshMemory],
  );

  const approveMemoryAction = useCallback(
    (id: string) => memoryAction(() => apiApproveMemory(id, crypto.randomUUID())),
    [memoryAction],
  );

  const rejectMemoryAction = useCallback(
    (id: string) => memoryAction(() => apiRejectMemory(id, crypto.randomUUID())),
    [memoryAction],
  );

  const deleteMemoryItemAction = useCallback(
    (id: string) => memoryAction(() => apiDeleteMemory(id, crypto.randomUUID())),
    [memoryAction],
  );

  const dismissSendError = useCallback(() => {
    const convId = conversationIdRef.current;
    if (convId !== null) updateConv(convId, (prev) => ({ ...prev, sendError: null }));
  }, [updateConv]);
  const dismissResolveError = useCallback(() => {
    const convId = conversationIdRef.current;
    if (convId !== null) updateConv(convId, (prev) => ({ ...prev, resolveError: null }));
  }, [updateConv]);
  const dismissMemoryError = useCallback(() => setMemoryError(null), []);
  const dismissAckError = useCallback(() => setAckError(null), []);
  const dismissConversationsError = useCallback(() => setConversationsError(null), []);

  // Unmount (logout / principal switch): the stream goes with it.
  useEffect(() => {
    return () => {
      esRef.current?.close();
      esRef.current = null;
    };
  }, []);

  // --- derived, per-conversation keyed state (the bound conversation) ---
  const current = conversationId !== null ? convStates[conversationId] : undefined;
  const run = current?.run ?? initialChatState();
  const currentConversation = useMemo(() => {
    if (conversationId === null) return null;
    return (
      convs.active.find((c) => c.id === conversationId) ??
      convs.archived.find((c) => c.id === conversationId) ??
      null
    );
  }, [conversationId, convs]);

  return {
    opened,
    openPanel,
    closePanel,
    conversations: convs.active,
    archivedConversations: convs.archived,
    currentConversation,
    listBusy,
    conversationsError,
    dismissConversationsError,
    newChatNonce,
    newConversation,
    selectConversation,
    renameConversation: renameConversationAction,
    archiveConversation: (id: string) => setArchivedAction(id, true),
    restoreConversation: (id: string) => setArchivedAction(id, false),
    deleteConversation: deleteConversationAction,
    messages: current?.messages ?? [],
    historyStatus: listStatus !== 'ready' ? listStatus : current?.status ?? 'ready',
    conversationId,
    retryHistory: loadHistory,
    run,
    active: isRunActive(run.phase),
    sending,
    sendError: current?.sendError ?? null,
    dismissSendError,
    send,
    cancel,
    retryStream,
    ackWarnings,
    ackBusy,
    ackError,
    dismissAckError,
    proposals: current?.proposals ?? [],
    resolving: current?.resolving ?? false,
    resolveError: current?.resolveError ?? null,
    dismissResolveError,
    proposalStop: current?.proposalStop ?? null,
    resolveProposal: resolveProposalAction,
    memory,
    memoryBusy,
    memoryError,
    dismissMemoryError,
    approveMemory: approveMemoryAction,
    rejectMemory: rejectMemoryAction,
    deleteMemoryItem: deleteMemoryItemAction,
  };
}
