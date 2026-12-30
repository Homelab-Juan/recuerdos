/**
 * useChat — the chat controller hook (M1b, ADR 0027 D6; M1c proposals).
 * Owns the panel open state, the conversation load, the send flow
 * (create-then-run with a per-send Idempotency-Key), the run-event
 * EventSource wiring, the cancel, and the conversation's write
 * proposals (M1c: loaded with the transcript, refreshed after each
 * terminal run, settled by resolveProposal with a fresh
 * Idempotency-Key per click). Server-authoritative throughout
 * (DESIGN §5.1 "no offline chat claims"): plain React state +
 * authedFetch + EventSource, no TanStack DB, no outbox — a network
 * failure renders as *unavailable*, never as queued durability.
 *
 * The hook lives in the authenticated shell (App), never inside the
 * panel: closing the panel does not kill an in-flight run's stream, and
 * reopening reloads the transcript from the server (the truth).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '../auth/client';
import {
  acknowledgeWarnings as apiAcknowledgeWarnings,
  approveMemory as apiApproveMemory,
  cancelRun as apiCancelRun,
  chatErrorFrom,
  createConversation,
  deleteConversation as apiDeleteConversation,
  deleteMemory as apiDeleteMemory,
  listConversations,
  listMemory as apiListMemory,
  listMessages,
  listProposals,
  rejectMemory as apiRejectMemory,
  resolveProposal as apiResolveProposal,
  startRun as apiStartRun,
  type AiMessage,
  type AiProposal,
  type AiProposalStop,
} from './api';
import { toMemoryItems, type MemoryItem } from './memory';
import {
  applyRunEvent,
  applyWarningsAck,
  beginRun,
  isRunActive,
  isTerminalRunEventType,
  markReconnecting,
  markStreamDown,
  parseRunEventFrame,
  type ChatErrorKind,
  type ChatRunState,
  initialChatState,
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

export interface ChatController {
  /** Panel visibility (the Drawer open state). */
  opened: boolean;
  openPanel: () => void;
  closePanel: () => void;
  /** The loaded transcript (server truth; empty until a load succeeds). */
  messages: AiMessage[];
  historyStatus: HistoryStatus;
  /** The conversation the panel is bound to (null = none exists yet). */
  conversationId: string | null;
  /** Reload conversations + the most recent transcript. */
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
   * The conversation's write proposals (newest first; M1c). Loaded with
   * the transcript (panel open) and refreshed after each terminal run —
   * proposal state is a first-class artifact of the conversation, never
   * a run event (API_CONTRACT §3.7).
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
  /** Delete the bound conversation (the deletion table's conversation
   *  row): the panel rebinds to the next-most-recent conversation (or
   *  none); the confirmed memories survive (principal-scoped). */
  deleteConversation: () => Promise<void>;
}

export function useChat(onSessionExpired?: (reason: string) => void): ChatController {
  const [opened, setOpened] = useState(false);
  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [historyStatus, setHistoryStatus] = useState<HistoryStatus>('ready');
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [run, setRun] = useState<ChatRunState>(initialChatState);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<SendError | null>(null);
  // M1c proposals: the conversation's write proposals + the decision's
  // honest states (server-authoritative; no offline claims).
  const [proposals, setProposals] = useState<AiProposal[]>([]);
  const [resolving, setResolving] = useState(false);
  const [resolveError, setResolveError] = useState<SendError | null>(null);
  const [proposalStop, setProposalStop] = useState<AiProposalStop | null>(null);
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
  // The ack target (M4): the LAST admitted run's id. The acknowledgment
  // stays meaningful after the run goes terminal (the notices keep
  // their record), so this ref is never nulled by terminal events —
  // runIdRef is (cancel/retryStream only serve the ACTIVE run).
  const lastRunIdRef = useRef<string | null>(null);
  const conversationIdRef = useRef<string | null>(null);
  // Generation counter: a stale load/refresh never clobbers a newer one.
  const loadGenRef = useRef(0);
  // Proposal loads carry their OWN generation counter: they refresh
  // alongside transcript loads but must never clobber (or be clobbered
  // by) them — two loads, two counters.
  const proposalGenRef = useRef(0);
  // Memory loads carry theirs too (a principal-scoped list refreshes
  // on its own cadence — panel open, resolves, memory actions).
  const memoryGenRef = useRef(0);
  const onSessionExpiredRef = useRef(onSessionExpired);
  useEffect(() => {
    onSessionExpiredRef.current = onSessionExpired;
  }, [onSessionExpired]);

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

  /** Re-pull the transcript (the server is the only authority). */
  const refreshMessages = useCallback(async () => {
    const convId = conversationIdRef.current;
    if (!convId) return;
    const gen = ++loadGenRef.current;
    try {
      const msgs = await listMessages(convId);
      if (gen === loadGenRef.current) setMessages(msgs);
    } catch {
      /* a failed refresh never clobbers the transcript already on screen */
    }
  }, []);

  /** Re-pull the conversation's write proposals (the server is the only
   *  authority). A separate generation counter from loadGenRef: proposal
   *  loads run alongside transcript loads and must never clobber them. */
  const refreshProposals = useCallback(async () => {
    const convId = conversationIdRef.current;
    if (!convId) {
      setProposals([]);
      return;
    }
    const gen = ++proposalGenRef.current;
    try {
      const props = await listProposals(convId);
      if (gen === proposalGenRef.current) setProposals(props);
    } catch {
      /* a failed refresh never clobbers the proposals already on screen */
    }
  }, []);

  /** Re-pull the reviewable memory (the server is the only authority).
   *  Its own generation counter: the list is principal-scoped and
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

  /** Load the most recent conversation + its messages (panel open). */
  const loadHistory = useCallback(async () => {
    const gen = ++loadGenRef.current;
    setHistoryStatus('loading');
    try {
      // The memory rides with the panel open (principal-scoped — it is
      // NOT conversation-scoped and survives conversation deletion).
      void refreshMemory();
      const convs = await listConversations();
      if (gen !== loadGenRef.current) return;
      if (convs.length === 0) {
        conversationIdRef.current = null;
        setConversationId(null);
        setMessages([]);
        setProposals([]);
        setHistoryStatus('ready');
        return;
      }
      const convId = convs[0].id; // newest first — the server's contract
      conversationIdRef.current = convId;
      setConversationId(convId);
      const msgs = await listMessages(convId);
      if (gen !== loadGenRef.current) return;
      setMessages(msgs);
      setHistoryStatus('ready');
      // The proposals ride with the transcript: a panel open loads both
      // (API_CONTRACT §3.7 — the chat loads proposals on panel open).
      void refreshProposals();
    } catch (e) {
      if (gen === loadGenRef.current) {
        setHistoryStatus('error');
        mapError(e);
      }
    }
  }, [mapError, refreshProposals, refreshMemory]);

  const openPanel = useCallback(() => {
    setOpened(true);
    void loadHistory();
  }, [loadHistory]);

  const closePanel = useCallback(() => {
    setOpened(false);
  }, []);

  /**
   * Subscribe to one run's durable event stream. The server replays from
   * Last-Event-ID and tails until a terminal event; the client closes on
   * the four true terminal types (run.retracted is NOT terminal — its
   * follow-up run.failed("retracted") must arrive). A dropped connection
   * auto-retries (reconnecting); a fatal one marks the stream honestly
   * unavailable.
   */
  const subscribe = useCallback(
    (runId: string) => {
      closeStream();
      const es = new EventSource(`/api/v1/ai/runs/${encodeURIComponent(runId)}/events`);
      esRef.current = es;
      const onEvent = (type: string) => (e: Event) => {
        const msg = e as MessageEvent<string>;
        const parsed = parseRunEventFrame({
          lastEventId: msg.lastEventId,
          type: msg.type,
          data: msg.data,
        });
        if (!parsed) return; // a malformed frame is tolerated, never fatal
        setRun((prev) => applyRunEvent(prev, parsed));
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
          void refreshMessages().then(() => {
            if (type === 'run.finished') {
              setRun((prev) => (prev.committed ? { ...prev, streamedText: '' } : prev));
            }
          });
          void refreshProposals();
          if (type === 'run.finished') {
            // The M7 review arrives in the BACKGROUND (a committed run
            // delegates its proposal's second opinion to the review
            // queue — ADR 0027 D6): the immediate refresh above may
            // race the worker, so ONE bounded delayed refresh surfaces
            // the record when it lands — no user action required.
            window.setTimeout(() => {
              void refreshProposals();
            }, 1200);
          }
        }
      };
      for (const type of RUN_EVENT_TYPES) es.addEventListener(type, onEvent(type));
      es.onerror = () => {
        if (es.readyState === EventSource.CLOSED) {
          setRun((prev) => markStreamDown(prev));
        } else {
          setRun((prev) => markReconnecting(prev));
        }
      };
    },
    [closeStream, refreshMessages, refreshProposals],
  );

  const send = useCallback(
    async (content: string): Promise<boolean> => {
      const trimmed = content.trim();
      if (trimmed === '' || sending) return false;
      setSending(true);
      setSendError(null);
      try {
        let convId = conversationIdRef.current;
        if (!convId) {
          const conv = await createConversation();
          convId = conv.id;
          conversationIdRef.current = convId;
          setConversationId(convId);
        }
        // One key per user send: the POST is replay-safe (the server
        // dedupes key+content), so a lost response never double-admits.
        const idempotencyKey = crypto.randomUUID();
        const accepted = await apiStartRun(convId, trimmed, idempotencyKey);
        runIdRef.current = accepted.id;
        lastRunIdRef.current = accepted.id;
        setRun(beginRun(accepted.id));
        // The run start persisted the user message atomically.
        void refreshMessages();
        subscribe(accepted.id);
        return true;
      } catch (e) {
        setSendError(mapError(e));
        return false;
      } finally {
        setSending(false);
      }
    },
    [sending, mapError, refreshMessages, subscribe],
  );

  const cancel = useCallback(() => {
    const id = runIdRef.current;
    if (!id) return;
    void apiCancelRun(id).catch((e: unknown) => {
      setSendError(mapError(e));
    });
    // The POST only acknowledges the cancel; the run.cancelled event
    // over the stream settles the phase truthfully.
  }, [mapError]);

  const retryStream = useCallback(() => {
    const id = runIdRef.current;
    if (!id) return;
    setRun((prev) => ({ ...prev, streamUnavailable: false, reconnecting: true }));
    subscribe(id); // a fresh EventSource: the server replays, the watermark dedupes
  }, [subscribe]);

  /**
   * The M4 acknowledgment gate (ADR 0029 D3): a REST mutation, NOT a
   * stream event — the route's answer (the updated run) stamps
   * warnings_acknowledged_at onto the run state via applyWarningsAck
   * (a run mismatch never absorbs an older run's ack). Idempotent by
   * state on the server; the write gate reads the same state, so an
   * ack made while the run is active unblocks its remaining writes.
   */
  const ackWarnings = useCallback(async () => {
    const id = lastRunIdRef.current;
    if (!id || ackBusy) return;
    setAckBusy(true);
    setAckError(null);
    try {
      const updated = await apiAcknowledgeWarnings(id);
      setRun((prev) =>
        applyWarningsAck(prev, id, updated.warnings_acknowledged_at ?? null),
      );
    } catch (e) {
      setAckError(mapError(e));
    } finally {
      setAckBusy(false);
    }
  }, [ackBusy, mapError]);

  /**
   * Settle one proposal's decision (M1c): a FRESH Idempotency-Key per
   * click — the server replays same-key + same-payload once, so a lost
   * response never double-settles. The answer's proposal replaces the
   * list entry (the server is the authority on what stands); its early
   * stop — when execution stopped before every change was decided —
   * rides proposalStop for an honest line (the proposal stays decidable).
   */
  const resolveProposalAction = useCallback(
    async (proposalId: string, accepted: string[], rejected: string[]) => {
      if (resolving) return;
      setResolving(true);
      setResolveError(null);
      setProposalStop(null);
      try {
        const out = await apiResolveProposal(
          proposalId,
          accepted,
          rejected,
          crypto.randomUUID(),
        );
        setProposals((prev) =>
          prev.map((p) => (p.id === out.proposal.id ? out.proposal : p)),
        );
        if (out.stop) setProposalStop(out.stop);
        // An accepted capture_memory created a pending memory item:
        // the review queue refreshes with the settle (the server is
        // the authority on what stands).
        void refreshMemory();
      } catch (e) {
        setResolveError(mapError(e));
      } finally {
        setResolving(false);
      }
    },
    [resolving, mapError, refreshMemory],
  );

  /** One memory action: busy + honest error states, then the list
   *  refreshes from the server (the decision's answer replaces the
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

  /** Delete the bound conversation: the server carries out the deletion
   *  table's conversation row (payload purges, sole-origin pending
   *  proposal discard, memory provenance detach — the confirmed memory
   *  survives). The panel rebinds to the next-most-recent conversation
   *  (or none) via a full history reload — no stale transcript. */
  const deleteConversationAction = useCallback(async () => {
    const convId = conversationIdRef.current;
    if (!convId || memoryBusy) return;
    setMemoryBusy(true);
    setMemoryError(null);
    try {
      await apiDeleteConversation(convId);
      conversationIdRef.current = null;
      setConversationId(null);
      setMessages([]);
      setProposals([]);
      await loadHistory();
    } catch (e) {
      setMemoryError(mapError(e));
    } finally {
      setMemoryBusy(false);
    }
  }, [memoryBusy, mapError, loadHistory]);

  const dismissSendError = useCallback(() => setSendError(null), []);
  const dismissResolveError = useCallback(() => setResolveError(null), []);
  const dismissMemoryError = useCallback(() => setMemoryError(null), []);
  const dismissAckError = useCallback(() => setAckError(null), []);

  // Unmount (logout / principal switch): the stream goes with it.
  useEffect(() => {
    return () => {
      esRef.current?.close();
      esRef.current = null;
    };
  }, []);

  return {
    opened,
    openPanel,
    closePanel,
    messages,
    historyStatus,
    conversationId,
    retryHistory: loadHistory,
    run,
    active: isRunActive(run.phase),
    sending,
    sendError,
    dismissSendError,
    send,
    cancel,
    retryStream,
    ackWarnings,
    ackBusy,
    ackError,
    dismissAckError,
    proposals,
    resolving,
    resolveError,
    dismissResolveError,
    proposalStop,
    resolveProposal: resolveProposalAction,
    memory,
    memoryBusy,
    memoryError,
    dismissMemoryError,
    approveMemory: approveMemoryAction,
    rejectMemory: rejectMemoryAction,
    deleteMemoryItem: deleteMemoryItemAction,
    deleteConversation: deleteConversationAction,
  };
}
