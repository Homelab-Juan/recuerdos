/**
 * runtime.ts — the chat run state machine (M1b, ADR 0027 D6; DESIGN.md
 * "AI harness run state" + §5.1). Pure TypeScript: no React, no fetch,
 * no copy imports. The UI maps phases to copy; this module owns the
 * lifecycle truth.
 *
 * Lifecycle:
 *   idle → pending (run accepted, queued)
 *        → streaming (run.started / message.delta)
 *        → tool-running (tool_call_started)
 *        → streaming (tool_call_result; deltas resume)
 *        → terminal: completed | cancelled | failed | retracted | interrupted
 *
 * Wire contract (server/internal/ai/harness_http.go + harness_runtime.go
 * emit sites): SSE frame ids are "<runID>:<seq>"; event types are
 * run.started, message.delta, tool_call_started, tool_call_result,
 * run.finished, run.failed, run.cancelled, run.retracted, run.interrupted.
 * Payloads: message.delta {text}; tool_call_started {call_seq, tool,
 * domain}; tool_call_result {call_seq, tool, status}; run.started
 * {provider_class}; run.finished {finish_reason, model}; run.failed
 * {failure_class, failure_detail}; run.retracted {reason, ref_id};
 * run.cancelled {}; run.interrupted {reason}.
 *
 * Two server rules this module encodes:
 *   1. Replay/dedupe — the server replays everything after Last-Event-ID;
 *      an event with seq ≤ the watermark is ignored, so a resume never
 *      duplicates a delta or re-applies a terminal.
 *   2. Retraction is NOT stream-terminal — retract() appends
 *      run.retracted and then run.failed(failure_class="retracted")
 *      ALWAYS follows, so the stream stays open after run.retracted and
 *      the later run.failed must not overwrite the retracted marking.
 *      Only run.finished | run.failed | run.cancelled | run.interrupted
 *      close the stream (isTerminalRunEventType).
 */

export type ChatPhase =
  | 'idle'
  | 'pending'
  | 'streaming'
  | 'tool-running'
  | 'completed'
  | 'cancelled'
  | 'failed'
  | 'retracted'
  | 'interrupted';

export type ToolCallStatus = 'running' | 'ok' | 'failed' | 'cancelled';

export interface ToolCallView {
  callSeq: number;
  tool: string;
  domain?: string;
  status: ToolCallStatus;
}

export interface ChatRunState {
  runId: string | null;
  phase: ChatPhase;
  /** The SSE dropped mid-run; EventSource auto-retries with Last-Event-ID. */
  reconnecting: boolean;
  /** The stream died for good (fatal HTTP error) while the run was active. */
  streamUnavailable: boolean;
  /** Highest event seq applied — the replay/dedupe watermark. */
  watermark: number;
  /** Deltas accumulated for the current (uncommitted) assistant turn. */
  streamedText: string;
  toolCalls: ToolCallView[];
  /** run.finished committed the answer; the transcript message is authoritative. */
  committed: boolean;
  /** run.retracted marked the streamed output: visible, never committed. */
  retracted: boolean;
  retractionReason?: string;
  retractionRefId?: string;
  failureClass?: string;
  failureDetail?: string;
}

/** One parsed SSE frame: the wire id "<runID>:<seq>" plus the event payload. */
export interface RunEventFrame {
  runId: string;
  seq: number;
  type: string;
  payload: Record<string, unknown>;
}

/** REST-layer error kinds (the copy dictionary renders one per kind). */
export type ChatErrorKind =
  | 'provider_unconfigured'
  | 'conversation_busy'
  | 'validation'
  | 'unauthenticated'
  | 'unavailable'
  | 'generic';

/**
 * The four true stream-terminal events (harness_runtime.go
 * isTerminalRunEventType). run.retracted is deliberately absent: the
 * server's retract() always appends a follow-up run.failed
 * (failure_class="retracted"), so the stream must stay open to receive it.
 */
export function isTerminalRunEventType(type: string): boolean {
  return (
    type === 'run.finished' ||
    type === 'run.failed' ||
    type === 'run.cancelled' ||
    type === 'run.interrupted'
  );
}

/** A run is active while the composer must stay disabled and cancel available. */
export function isRunActive(phase: ChatPhase): boolean {
  return phase === 'pending' || phase === 'streaming' || phase === 'tool-running';
}

function isTerminalPhase(phase: ChatPhase): boolean {
  return (
    phase === 'completed' ||
    phase === 'cancelled' ||
    phase === 'failed' ||
    phase === 'retracted' ||
    phase === 'interrupted'
  );
}

export function initialChatState(): ChatRunState {
  return {
    runId: null,
    phase: 'idle',
    reconnecting: false,
    streamUnavailable: false,
    watermark: 0,
    streamedText: '',
    toolCalls: [],
    committed: false,
    retracted: false,
  };
}

/** A freshly admitted run (POST /runs answered 201): queued, nothing streamed yet. */
export function beginRun(runId: string): ChatRunState {
  return {
    runId,
    phase: 'pending',
    reconnecting: false,
    streamUnavailable: false,
    watermark: 0,
    streamedText: '',
    toolCalls: [],
    committed: false,
    retracted: false,
  };
}

/**
 * Parse one SSE frame. The id is "<runID>:<seq>" (split on the LAST
 * colon); a malformed id yields null (tolerated, never fatal). A missing
 * or malformed data payload degrades to {} — the event still counts
 * against the watermark.
 */
export function parseRunEventFrame(input: {
  lastEventId: string;
  type: string;
  data: string | null;
}): RunEventFrame | null {
  const sep = input.lastEventId.lastIndexOf(':');
  if (sep < 0) return null;
  const runId = input.lastEventId.slice(0, sep);
  const seqText = input.lastEventId.slice(sep + 1);
  if (seqText === '') return null;
  const seq = Number(seqText);
  if (runId === '' || !Number.isInteger(seq) || seq < 0) return null;
  let payload: Record<string, unknown> = {};
  if (input.data) {
    try {
      const parsed: unknown = JSON.parse(input.data);
      if (parsed !== null && typeof parsed === 'object') {
        payload = parsed as Record<string, unknown>;
      }
    } catch {
      /* a malformed payload frame is tolerated; the watermark still advances */
    }
  }
  return { runId, seq, type: input.type, payload };
}

/**
 * Map a harness REST failure onto its honest UI kind (mapHarnessErr's
 * shapes: 404 hidden≡missing, 409 busy/idempotency, 422 validation,
 * 503 unconfigured/unavailable). Network failures never reach here —
 * the hook maps those to 'unavailable' directly (never queued
 * durability: DESIGN §5.1 "no offline chat claims").
 */
export function chatErrorKind(status: number, code: string): ChatErrorKind {
  if (status === 401) return 'unauthenticated';
  if (status === 503) {
    return code === 'provider_unconfigured' ? 'provider_unconfigured' : 'unavailable';
  }
  if (status === 409) {
    return code === 'conversation_busy' ? 'conversation_busy' : 'generic';
  }
  if (status === 422) return 'validation';
  return 'generic';
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v !== '' ? v : undefined;
}

function int(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isInteger(v) ? v : undefined;
}

function toolStatus(v: unknown): ToolCallStatus | undefined {
  return v === 'ok' || v === 'failed' || v === 'cancelled' ? v : undefined;
}

/**
 * The pure reducer: apply one parsed run-event frame to the run state.
 * Returns the SAME reference when the frame changes nothing (a replayed
 * or out-of-order-old event), so React can skip the re-render.
 */
export function applyRunEvent(state: ChatRunState, ev: RunEventFrame): ChatRunState {
  // Replay/dedupe: events at or below the watermark were already applied
  // (Last-Event-ID resume must produce no duplicate deltas).
  if (ev.seq <= state.watermark) return state;

  const next: ChatRunState = {
    ...state,
    watermark: ev.seq,
    // Any applied frame proves the stream is alive.
    reconnecting: false,
    streamUnavailable: false,
  };

  switch (ev.type) {
    case 'run.started': {
      if (next.phase === 'idle' || next.phase === 'pending') next.phase = 'streaming';
      break;
    }
    case 'message.delta': {
      const text = str(ev.payload.text);
      if (text !== undefined) next.streamedText += text;
      if (!isTerminalPhase(next.phase)) next.phase = 'streaming';
      break;
    }
    case 'tool_call_started': {
      const callSeq = int(ev.payload.call_seq);
      const tool = str(ev.payload.tool);
      if (callSeq !== undefined && tool !== undefined) {
        const domain = str(ev.payload.domain);
        const view: ToolCallView = { callSeq, tool, domain, status: 'running' };
        const existing = next.toolCalls.findIndex((tc) => tc.callSeq === callSeq);
        next.toolCalls =
          existing >= 0
            ? next.toolCalls.map((tc, i) => (i === existing ? view : tc))
            : [...next.toolCalls, view];
        if (!isTerminalPhase(next.phase)) next.phase = 'tool-running';
      }
      break;
    }
    case 'tool_call_result': {
      const callSeq = int(ev.payload.call_seq);
      const status = toolStatus(ev.payload.status);
      if (callSeq !== undefined && status !== undefined) {
        const existing = next.toolCalls.findIndex((tc) => tc.callSeq === callSeq);
        next.toolCalls =
          existing >= 0
            ? next.toolCalls.map((tc, i) => (i === existing ? { ...tc, status } : tc))
            : // Tolerate a result whose started frame never arrived.
              [...next.toolCalls, { callSeq, tool: str(ev.payload.tool) ?? `#${callSeq}`, status }];
        if (!isTerminalPhase(next.phase)) next.phase = 'streaming';
      }
      break;
    }
    case 'run.retracted': {
      next.retracted = true;
      next.retractionReason = str(ev.payload.reason);
      next.retractionRefId = str(ev.payload.ref_id);
      // Streamed output stays visible (marked by the UI), never committed.
      if (!isTerminalPhase(next.phase)) next.phase = 'retracted';
      break;
    }
    case 'run.finished': {
      next.committed = true;
      if (!isTerminalPhase(next.phase)) next.phase = 'completed';
      break;
    }
    case 'run.failed': {
      next.failureClass = str(ev.payload.failure_class);
      next.failureDetail = str(ev.payload.failure_detail);
      // The retraction pair: run.retracted already marked the output and
      // its follow-up run.failed(failure_class="retracted") must not
      // overwrite the retracted state.
      if (next.phase === 'retracted') break;
      if (!isTerminalPhase(next.phase)) next.phase = 'failed';
      break;
    }
    case 'run.cancelled': {
      if (!isTerminalPhase(next.phase)) next.phase = 'cancelled';
      break;
    }
    case 'run.interrupted': {
      if (!isTerminalPhase(next.phase)) next.phase = 'interrupted';
      break;
    }
    default:
      // Unknown event type: tolerated — the watermark advance above is
      // the whole reaction (a future event vocabulary cannot wedge the UI).
      break;
  }
  return next;
}

/**
 * The stream dropped while the run is active and EventSource is
 * auto-retrying (it resends Last-Event-ID; the replay dedupes). No-op
 * once the run is terminal — a closed stream after a terminal event is
 * the normal end, not a failure.
 */
export function markReconnecting(state: ChatRunState): ChatRunState {
  if (state.runId === null || isTerminalPhase(state.phase) || state.reconnecting) return state;
  return { ...state, reconnecting: true, streamUnavailable: false };
}

/**
 * A fatal stream error (readyState CLOSED: the server refused the
 * subscribe, e.g. 404) while the run is active — honest *unavailable*,
 * never fake data. retryStream() re-subscribes: the server replays from
 * the beginning and the watermark dedupes.
 */
export function markStreamDown(state: ChatRunState): ChatRunState {
  if (state.runId === null || isTerminalPhase(state.phase) || state.streamUnavailable) {
    return state;
  }
  return { ...state, reconnecting: false, streamUnavailable: true };
}
