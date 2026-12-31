import { describe, expect, it } from 'vitest';
import {
  applyRunEvent,
  applyWarningsAck,
  beginRun,
  chatErrorKind,
  cursorSeq,
  initialChatState,
  isRunActive,
  isSnapshotRunActive,
  isTerminalRunEventType,
  markReconnecting,
  markStreamDown,
  parseRunEventFrame,
  runStateFromSnapshotRun,
  type ChatPhase,
  type ChatRunState,
  type RunEventFrame,
} from './runtime';
import type { AiRun } from './api';

function frame(seq: number, type: string, payload: Record<string, unknown> = {}): RunEventFrame {
  return { runId: 'run-1', seq, type, payload };
}

/** Feed frames in order, collecting the phase after each — the transition transcript. */
function feedTranscript(start: ChatRunState, frames: RunEventFrame[]): {
  states: ChatRunState[];
  phases: ChatPhase[];
} {
  const states: ChatRunState[] = [];
  let s = start;
  for (const f of frames) {
    s = applyRunEvent(s, f);
    states.push(s);
  }
  return { states, phases: states.map((s) => s.phase) };
}

describe('initialChatState / beginRun', () => {
  it('starts idle with no run', () => {
    const s = initialChatState();
    expect(s.phase).toBe('idle');
    expect(s.runId).toBeNull();
    expect(s.watermark).toBe(0);
    expect(s.streamedText).toBe('');
    expect(s.toolCalls).toEqual([]);
    expect(s.committed).toBe(false);
    expect(s.retracted).toBe(false);
    // The M4 safety plane starts empty (a run pre-screens on its own).
    expect(s.hardStops).toEqual([]);
    expect(s.warnings).toEqual([]);
    expect(s.warningsAcknowledgedAt).toBeNull();
    expect(s.prescreened).toBe(false);
  });

  it('beginRun admits a queued run and resets the previous turn', () => {
    let s = beginRun('run-old');
    s = applyRunEvent(s, frame(1, 'run.started', { provider_class: 'homelab-llm' }));
    s = applyRunEvent(s, frame(2, 'message.delta', { text: 'stale ' }));
    s = applyRunEvent(s, frame(3, 'run.finished', { finish_reason: 'stop', model: 'm' }));
    expect(s.phase).toBe('completed');

    s = beginRun('run-new');
    expect(s.runId).toBe('run-new');
    expect(s.phase).toBe('pending');
    expect(s.watermark).toBe(0);
    expect(s.streamedText).toBe('');
    expect(s.committed).toBe(false);
    expect(isRunActive(s.phase)).toBe(true);
  });
});

describe('isTerminalRunEventType / isRunActive', () => {
  it('only the four true terminal events close the stream', () => {
    expect(isTerminalRunEventType('run.finished')).toBe(true);
    expect(isTerminalRunEventType('run.failed')).toBe(true);
    expect(isTerminalRunEventType('run.cancelled')).toBe(true);
    expect(isTerminalRunEventType('run.interrupted')).toBe(true);
    // retract() always appends a follow-up run.failed("retracted"): the
    // stream must stay open after run.retracted.
    expect(isTerminalRunEventType('run.retracted')).toBe(false);
    expect(isTerminalRunEventType('run.started')).toBe(false);
    expect(isTerminalRunEventType('message.delta')).toBe(false);
    expect(isTerminalRunEventType('tool_call_started')).toBe(false);
    expect(isTerminalRunEventType('tool_call_result')).toBe(false);
  });

  it('active = pending/streaming/tool-running only', () => {
    for (const p of ['pending', 'streaming', 'tool-running'] as ChatPhase[]) {
      expect(isRunActive(p)).toBe(true);
    }
    for (const p of ['idle', 'completed', 'cancelled', 'failed', 'retracted', 'interrupted'] as ChatPhase[]) {
      expect(isRunActive(p)).toBe(false);
    }
  });
});

describe('parseRunEventFrame', () => {
  it('parses the "<runID>:<seq>" wire id and the payload', () => {
    expect(
      parseRunEventFrame({ lastEventId: 'run-1:7', type: 'message.delta', data: '{"text":"hi"}' }),
    ).toEqual({ runId: 'run-1', seq: 7, type: 'message.delta', payload: { text: 'hi' } });
  });

  it('splits on the LAST colon (an id may not contain one, but be safe)', () => {
    const f = parseRunEventFrame({ lastEventId: 'a:b:3', type: 'run.cancelled', data: '{}' });
    expect(f).toEqual({ runId: 'a:b', seq: 3, type: 'run.cancelled', payload: {} });
  });

  it('tolerates empty, malformed and missing payloads', () => {
    expect(parseRunEventFrame({ lastEventId: 'run-1:1', type: 'run.cancelled', data: '' }))
      .toEqual({ runId: 'run-1', seq: 1, type: 'run.cancelled', payload: {} });
    expect(parseRunEventFrame({ lastEventId: 'run-1:2', type: 'message.delta', data: '{oops' })?.payload)
      .toEqual({});
    expect(parseRunEventFrame({ lastEventId: 'run-1:3', type: 'message.delta', data: 'null' })?.payload)
      .toEqual({});
  });

  it('returns null on a malformed wire id', () => {
    expect(parseRunEventFrame({ lastEventId: 'nosep', type: 'run.started', data: '{}' })).toBeNull();
    expect(parseRunEventFrame({ lastEventId: 'run-1:', type: 'run.started', data: '{}' })).toBeNull();
    expect(parseRunEventFrame({ lastEventId: 'run-1:x', type: 'run.started', data: '{}' })).toBeNull();
    expect(parseRunEventFrame({ lastEventId: ':4', type: 'run.started', data: '{}' })).toBeNull();
  });
});

describe('happy path with a tool round', () => {
  // The recorded shape of the e2e stub's default run: streamed deltas,
  // a weekly_summary tool round, then the committed answer.
  const frames = [
    frame(1, 'run.started', { provider_class: 'homelab-llm' }),
    frame(2, 'message.delta', { text: 'Let me ' }),
    frame(3, 'message.delta', { text: 'check your week. ' }),
    frame(4, 'tool_call_started', { call_seq: 1, tool: 'weekly_summary', domain: 'training' }),
    frame(5, 'tool_call_result', { call_seq: 1, tool: 'weekly_summary', status: 'ok' }),
    frame(6, 'message.delta', { text: 'Stubbed answer: ' }),
    frame(7, 'message.delta', { text: 'your week is on record.' }),
    frame(8, 'run.finished', { finish_reason: 'stop', model: 'stub-model' }),
  ];

  it('transitions pending → streaming → tool-running → streaming → completed', () => {
    const { phases, states } = feedTranscript(beginRun('run-1'), frames);
    expect(phases).toEqual([
      'streaming',
      'streaming',
      'streaming',
      'tool-running',
      'streaming',
      'streaming',
      'streaming',
      'completed',
    ]);
    const final = states[states.length - 1];
    expect(final.committed).toBe(true);
    expect(final.watermark).toBe(8);
    expect(final.reconnecting).toBe(false);
    expect(final.streamUnavailable).toBe(false);
  });

  it('accumulates deltas across the tool round and records the tool call', () => {
    const { states } = feedTranscript(beginRun('run-1'), frames);
    const final = states[states.length - 1];
    expect(final.streamedText).toBe(
      'Let me check your week. Stubbed answer: your week is on record.',
    );
    expect(final.toolCalls).toEqual([
      { callSeq: 1, tool: 'weekly_summary', domain: 'training', status: 'ok' },
    ]);
    // The tool-running moment carried the running view.
    const mid = states[3];
    expect(mid.toolCalls[0]).toMatchObject({ tool: 'weekly_summary', status: 'running' });
  });

  it('never claims an answer before run.finished commits', () => {
    let s = beginRun('run-1');
    for (const f of frames.slice(0, 7)) s = applyRunEvent(s, f);
    expect(s.committed).toBe(false);
    expect(s.phase).toBe('streaming');
    s = applyRunEvent(s, frames[7]);
    expect(s.committed).toBe(true);
  });
});

describe('replay/dedupe', () => {
  it('ignores a replayed seq (no duplicate deltas, same reference)', () => {
    let s = beginRun('run-1');
    s = applyRunEvent(s, frame(1, 'run.started', { provider_class: 'homelab-llm' }));
    s = applyRunEvent(s, frame(2, 'message.delta', { text: 'ab' }));
    const before = s;
    // A Last-Event-ID replay of seq 2 (and anything older):
    const replay = applyRunEvent(s, frame(2, 'message.delta', { text: 'ab' }));
    expect(replay).toBe(before);
    expect(replay.streamedText).toBe('ab');
  });

  it('a terminal applied twice stays terminal and idempotent', () => {
    let s = beginRun('run-1');
    s = applyRunEvent(s, frame(1, 'run.started'));
    s = applyRunEvent(s, frame(2, 'run.finished', { finish_reason: 'stop', model: 'm' }));
    expect(s.phase).toBe('completed');
    const again = applyRunEvent(s, frame(2, 'run.finished', { finish_reason: 'stop', model: 'm' }));
    expect(again).toBe(s);
    expect(again.committed).toBe(true);
  });

  it('full-stream replay after a reconnect reproduces the same final state', () => {
    const frames = [
      frame(1, 'run.started', { provider_class: 'homelab-llm' }),
      frame(2, 'message.delta', { text: 'hello ' }),
      frame(3, 'message.delta', { text: 'world' }),
      frame(4, 'run.finished', { finish_reason: 'stop', model: 'm' }),
    ];
    const first = feedTranscript(beginRun('run-1'), frames).states.at(-1)!;
    // Reconnect: a fresh subscription replays everything from seq 1
    // while the client still holds its watermark.
    let s = first;
    for (const f of frames) s = applyRunEvent(s, f);
    expect(s).toBe(first);
    expect(s.streamedText).toBe('hello world');
  });
});

describe('cancel mid-stream', () => {
  it('settles as cancelled, keeping the streamed text truthful', () => {
    let s = beginRun('run-1');
    s = applyRunEvent(s, frame(1, 'run.started'));
    s = applyRunEvent(s, frame(2, 'message.delta', { text: 'slow 0… ' }));
    s = applyRunEvent(s, frame(3, 'message.delta', { text: 'slow 1… ' }));
    s = applyRunEvent(s, frame(4, 'run.cancelled', {}));
    expect(s.phase).toBe('cancelled');
    expect(s.streamedText).toBe('slow 0… slow 1… ');
    expect(s.committed).toBe(false);
    expect(isRunActive(s.phase)).toBe(false);
    // A late delta after the cancel does not resurrect the run.
    const late = applyRunEvent(s, frame(5, 'message.delta', { text: 'more' }));
    expect(late.phase).toBe('cancelled');
    expect(late.streamedText).toBe('slow 0… slow 1… more');
  });
});

describe('provider failure', () => {
  it('fails honestly with the failure class — no fabricated answer', () => {
    let s = beginRun('run-1');
    s = applyRunEvent(s, frame(1, 'run.started'));
    s = applyRunEvent(s, frame(2, 'message.delta', { text: 'partial ' }));
    s = applyRunEvent(
      s,
      frame(3, 'run.failed', {
        failure_class: 'provider_unreachable',
        failure_detail: 'status 500: boom',
      }),
    );
    expect(s.phase).toBe('failed');
    expect(s.failureClass).toBe('provider_unreachable');
    expect(s.failureDetail).toBe('status 500: boom');
    expect(s.committed).toBe(false);
    expect(s.streamedText).toBe('partial '); // what streamed stays visible
  });

  it('a failure with no streamed text still fails (boom before any delta)', () => {
    let s = beginRun('run-1');
    s = applyRunEvent(s, frame(1, 'run.started'));
    s = applyRunEvent(s, frame(2, 'run.failed', { failure_class: 'provider_unreachable' }));
    expect(s.phase).toBe('failed');
    expect(s.streamedText).toBe('');
    expect(s.committed).toBe(false);
  });
});

describe('retraction', () => {
  it('marks the output retracted; the follow-up run.failed("retracted") does not overwrite it', () => {
    let s = beginRun('run-1');
    s = applyRunEvent(s, frame(1, 'run.started'));
    s = applyRunEvent(s, frame(2, 'message.delta', { text: 'streamed output ' }));
    s = applyRunEvent(
      s,
      frame(3, 'run.retracted', { reason: 'deleted', ref_id: 'msg-9' }),
    );
    expect(s.phase).toBe('retracted');
    expect(s.retracted).toBe(true);
    expect(s.retractionReason).toBe('deleted');
    expect(s.retractionRefId).toBe('msg-9');
    expect(s.committed).toBe(false);
    expect(s.streamedText).toBe('streamed output '); // stays visible, marked

    // The server's retract() ALWAYS appends run.failed("retracted") next:
    s = applyRunEvent(
      s,
      frame(4, 'run.failed', {
        failure_class: 'retracted',
        failure_detail: 'context ref msg-9 was deleted; the run\'s output is discarded',
      }),
    );
    expect(s.phase).toBe('retracted'); // never downgraded to failed
    expect(s.failureClass).toBe('retracted');
    expect(s.committed).toBe(false);
    expect(isTerminalRunEventType('run.retracted')).toBe(false);
    expect(isTerminalRunEventType('run.failed')).toBe(true);
  });
});

describe('interrupted', () => {
  it('the server restarted mid-run — honest interrupted state', () => {
    let s = beginRun('run-1');
    s = applyRunEvent(s, frame(1, 'run.started'));
    s = applyRunEvent(s, frame(2, 'message.delta', { text: 'half an answer' }));
    s = applyRunEvent(s, frame(3, 'run.interrupted', { reason: 'restart' }));
    expect(s.phase).toBe('interrupted');
    expect(s.committed).toBe(false);
    expect(s.streamedText).toBe('half an answer');
  });
});

describe('reconnecting / stream health', () => {
  it('markReconnecting is non-terminal truth; any applied event clears it', () => {
    let s = beginRun('run-1');
    s = applyRunEvent(s, frame(1, 'run.started'));
    s = applyRunEvent(s, frame(2, 'message.delta', { text: 'ab' }));
    s = markReconnecting(s);
    expect(s.reconnecting).toBe(true);
    expect(s.phase).toBe('streaming'); // the run lifecycle is unchanged
    s = applyRunEvent(s, frame(3, 'message.delta', { text: 'cd' }));
    expect(s.reconnecting).toBe(false);
    expect(s.streamedText).toBe('abcd');
  });

  it('markReconnecting is a no-op once the run is terminal', () => {
    let s = beginRun('run-1');
    s = applyRunEvent(s, frame(1, 'run.finished', { finish_reason: 'stop', model: 'm' }));
    expect(markReconnecting(s)).toBe(s);
  });

  it('markStreamDown marks a fatal stream loss; the next event revives it', () => {
    let s = beginRun('run-1');
    s = applyRunEvent(s, frame(1, 'run.started'));
    s = markStreamDown(s);
    expect(s.streamUnavailable).toBe(true);
    expect(s.reconnecting).toBe(false);
    s = applyRunEvent(s, frame(2, 'message.delta', { text: 'x' }));
    expect(s.streamUnavailable).toBe(false);
  });

  it('markStreamDown is a no-op on an idle/terminal run', () => {
    const idle = initialChatState();
    expect(markStreamDown(idle)).toBe(idle);
    let s = beginRun('run-1');
    s = applyRunEvent(s, frame(1, 'run.cancelled', {}));
    expect(markStreamDown(s).streamUnavailable).toBe(false);
  });
});

describe('out-of-order and unknown-event tolerance', () => {
  it('an unknown event type advances the watermark without wedging the UI', () => {
    let s = beginRun('run-1');
    s = applyRunEvent(s, frame(1, 'run.started'));
    const before = s;
    s = applyRunEvent(s, frame(2, 'some.future.event', { whatever: true }));
    expect(s).not.toBe(before); // the watermark advanced…
    expect(s.watermark).toBe(2);
    expect(s.phase).toBe('streaming'); // …but nothing else moved
    // A real event at the old seq is now a replay and ignored.
    expect(applyRunEvent(s, frame(2, 'message.delta', { text: 'old' }))).toBe(s);
    // The next real event still applies.
    s = applyRunEvent(s, frame(3, 'message.delta', { text: 'new' }));
    expect(s.streamedText).toBe('new');
  });

  it('a malformed payload frame counts but changes nothing', () => {
    let s = beginRun('run-1');
    s = applyRunEvent(s, frame(1, 'run.started'));
    const parsed = parseRunEventFrame({ lastEventId: 'run-1:2', type: 'message.delta', data: '{oops' });
    expect(parsed).not.toBeNull();
    s = applyRunEvent(s, parsed!);
    expect(s.streamedText).toBe('');
    expect(s.watermark).toBe(2);
    expect(s.phase).toBe('streaming');
  });

  it('a tool_call_result without its started frame is tolerated', () => {
    let s = beginRun('run-1');
    s = applyRunEvent(s, frame(1, 'run.started'));
    s = applyRunEvent(
      s,
      frame(2, 'tool_call_result', { call_seq: 7, tool: 'list_workouts', status: 'failed' }),
    );
    expect(s.toolCalls).toEqual([{ callSeq: 7, tool: 'list_workouts', status: 'failed' }]);
    expect(s.phase).toBe('streaming');
  });

  it('a tool_call_started with a missing call_seq/tool is ignored (watermark only)', () => {
    let s = beginRun('run-1');
    s = applyRunEvent(s, frame(1, 'run.started'));
    const before = s;
    s = applyRunEvent(s, frame(2, 'tool_call_started', { tool: '' }));
    expect(s.toolCalls).toEqual([]);
    expect(s.phase).toBe('streaming');
    expect(s.watermark).toBe(2);
    expect(s).not.toBe(before);
  });
});

describe('M4 safety plane (ADR 0029 D3)', () => {
  const PRESCREEN = frame(1, 'run.prescreen', {
    hard_stop_ids: ['emergency-referral'],
    warning_ids: ['weak-evidence'],
  });
  const HARD_STOP = frame(2, 'run.hard_stop', {
    rule_id: 'emergency-referral',
    title: 'Emergency or same-day medical signs',
    notice: 'Call the local emergency number (112 in the EU/UK).',
  });
  const WARNINGS = frame(3, 'run.warnings', {
    warnings: [
      {
        rule_id: 'weak-evidence',
        title: 'Weak or contested evidence',
        detail: 'MON — contested: MON-07, MON-08',
      },
    ],
  });

  it('records the pre-screen marker, the fixed notices and the warnings — the phase never moves', () => {
    let s = beginRun('run-1');
    s = applyRunEvent(s, PRESCREEN);
    expect(s.prescreened).toBe(true);
    expect(s.phase).toBe('pending'); // the pre-screen runs BEFORE the first round
    s = applyRunEvent(s, HARD_STOP);
    expect(s.hardStops).toEqual([
      {
        ruleId: 'emergency-referral',
        title: 'Emergency or same-day medical signs',
        notice: 'Call the local emergency number (112 in the EU/UK).',
      },
    ]);
    s = applyRunEvent(s, WARNINGS);
    expect(s.warnings).toEqual([
      {
        ruleId: 'weak-evidence',
        title: 'Weak or contested evidence',
        detail: 'MON — contested: MON-07, MON-08',
      },
    ]);
    expect(s.warningsAcknowledgedAt).toBeNull();
    // Reading B: the gate is the write seam, not the answer — the run
    // continues, so the lifecycle phase is untouched by all three.
    expect(s.phase).toBe('pending');
  });

  it('replays are deduped by the watermark AND by rule id', () => {
    let s = beginRun('run-1');
    s = applyRunEvent(s, PRESCREEN);
    s = applyRunEvent(s, HARD_STOP);
    s = applyRunEvent(s, WARNINGS);
    const before = s;
    // A Last-Event-ID replay of an old seq: the same reference.
    expect(applyRunEvent(s, HARD_STOP)).toBe(before);
    // A duplicate rule at a NEWER seq: deduped by rule id, both lists.
    const dupHard = applyRunEvent(s, frame(4, 'run.hard_stop', HARD_STOP.payload));
    expect(dupHard.hardStops).toHaveLength(1);
    const dupWarn = applyRunEvent(s, frame(5, 'run.warnings', WARNINGS.payload));
    expect(dupWarn.warnings).toHaveLength(1);
  });

  it('beginRun resets the safety state — a new run pre-screens on its own', () => {
    const populated = feedTranscript(beginRun('run-1'), [PRESCREEN, HARD_STOP, WARNINGS])
      .states.at(-1)!;
    // The reset is only meaningful against a populated state.
    expect(populated.hardStops).toHaveLength(1);
    expect(populated.warnings).toHaveLength(1);
    const fresh = beginRun('run-2');
    expect(fresh.hardStops).toEqual([]);
    expect(fresh.warnings).toEqual([]);
    expect(fresh.warningsAcknowledgedAt).toBeNull();
    expect(fresh.prescreened).toBe(false);
  });

  it('records the blocked tool status — the write gate held the call, the run continues', () => {
    let s = beginRun('run-1');
    s = applyRunEvent(s, frame(1, 'run.started'));
    s = applyRunEvent(
      s,
      frame(2, 'tool_call_started', { call_seq: 1, tool: 'create_plan', domain: 'training' }),
    );
    s = applyRunEvent(
      s,
      frame(3, 'tool_call_result', { call_seq: 1, tool: 'create_plan', status: 'blocked' }),
    );
    expect(s.toolCalls[0].status).toBe('blocked');
    expect(s.phase).toBe('streaming'); // reading B: the run continues either way
  });

  it('malformed warning entries are skipped; the frame still counts', () => {
    let s = beginRun('run-1');
    s = applyRunEvent(
      s,
      frame(1, 'run.warnings', {
        warnings: [null, 42, { title: 'no rule id' }, { rule_id: 'expiry-soon' }],
      }),
    );
    expect(s.warnings).toEqual([{ ruleId: 'expiry-soon', title: '', detail: '' }]);
    expect(s.watermark).toBe(1);
    // A frame with no warnings list at all: tolerated, watermark only.
    const before = s;
    const empty = applyRunEvent(s, frame(2, 'run.warnings', {}));
    expect(empty.warnings).toEqual(before.warnings);
    expect(empty.watermark).toBe(2);
  });

  it('applyWarningsAck stamps the run state — a run mismatch is a no-op', () => {
    let s = beginRun('run-1');
    s = applyRunEvent(s, WARNINGS);
    s = applyWarningsAck(s, 'run-1', '2026-12-30T12:00:00Z');
    expect(s.warningsAcknowledgedAt).toBe('2026-12-30T12:00:00Z');
    expect(s.warnings).toHaveLength(1); // the ack changes no notice
    // A newer run's state never absorbs an older run's ack.
    expect(applyWarningsAck(s, 'run-2', 'x')).toBe(s);
    // Idempotent by state: a repeat stamps the same value.
    const again = applyWarningsAck(s, 'run-1', '2026-12-30T12:00:00Z');
    expect(again.warningsAcknowledgedAt).toBe('2026-12-30T12:00:00Z');
  });
});

describe('chatErrorKind', () => {
  it('maps the harness REST shapes onto honest UI kinds', () => {
    expect(chatErrorKind(503, 'provider_unconfigured')).toBe('provider_unconfigured');
    expect(chatErrorKind(503, 'harness_unavailable')).toBe('unavailable');
    expect(chatErrorKind(409, 'conversation_busy')).toBe('conversation_busy');
    expect(chatErrorKind(409, 'idempotency_key_reuse')).toBe('generic');
    expect(chatErrorKind(401, 'unauthenticated')).toBe('unauthenticated');
    expect(chatErrorKind(422, 'validation_failed')).toBe('validation');
    expect(chatErrorKind(404, 'not_found')).toBe('generic');
    expect(chatErrorKind(500, 'internal_error')).toBe('generic');
  });
});

// ---------- ADR 0032 D6: the snapshot re-attach path ----------

describe('cursorSeq', () => {
  it('parses the "<runID>:<seq>" wire id', () => {
    expect(cursorSeq('run-1:7')).toBe(7);
    expect(cursorSeq('run-1:0')).toBe(0);
    // The id splits on the LAST colon: a run id containing colons keeps
    // its seq intact.
    expect(cursorSeq('run:x:12')).toBe(12);
  });

  it('absent or malformed cursors are null (the caller falls back)', () => {
    expect(cursorSeq(null)).toBeNull();
    expect(cursorSeq(undefined)).toBeNull();
    expect(cursorSeq('')).toBeNull();
    expect(cursorSeq('run-1')).toBeNull();
    expect(cursorSeq('run-1:abc')).toBeNull();
    expect(cursorSeq('run-1:-3')).toBeNull();
  });
});

describe('isSnapshotRunActive', () => {
  it('only queued/running runs are live server-side', () => {
    const run = (status: AiRun['status']): AiRun => ({
      id: 'run-1',
      conversation_id: 'c1',
      user_message_id: 'm1',
      status,
      last_seq: 0,
      created_at: 'x',
      updated_at: 'y',
    });
    expect(isSnapshotRunActive(run('queued'))).toBe(true);
    expect(isSnapshotRunActive(run('running'))).toBe(true);
    expect(isSnapshotRunActive(run('completed'))).toBe(false);
    expect(isSnapshotRunActive(run('failed'))).toBe(false);
    expect(isSnapshotRunActive(run('cancelled'))).toBe(false);
    expect(isSnapshotRunActive(run('interrupted'))).toBe(false);
    expect(isSnapshotRunActive(null)).toBe(false);
    expect(isSnapshotRunActive(undefined)).toBe(false);
  });
});

describe('runStateFromSnapshotRun', () => {
  const baseRun = (over: Partial<AiRun> = {}): AiRun => ({
    id: 'run-1',
    conversation_id: 'c1',
    user_message_id: 'm1',
    status: 'completed',
    last_seq: 9,
    created_at: 'x',
    updated_at: 'y',
    ...over,
  });

  it('no run: the honest idle state (an empty transcript)', () => {
    const s = runStateFromSnapshotRun(null);
    expect(s.phase).toBe('idle');
    expect(s.runId).toBeNull();
    expect(s.watermark).toBe(0);
    expect(s.committed).toBe(false);
  });

  it('a live run maps to its active phase and expects the strict-after re-attach', () => {
    const queued = runStateFromSnapshotRun(baseRun({ status: 'queued', last_seq: 0 }), 0);
    expect(queued.phase).toBe('pending');
    expect(queued.runId).toBe('run-1');
    expect(isRunActive(queued.phase)).toBe(true);

    const running = runStateFromSnapshotRun(baseRun({ status: 'running', last_seq: 4 }), 4);
    expect(running.phase).toBe('streaming');
    // The watermark starts at the resume cursor: replayed older events
    // dedupe through the reducer's seq ≤ watermark rule.
    expect(running.watermark).toBe(4);
    expect(isRunActive(running.phase)).toBe(true);
  });

  it('a completed run is COMMITTED — the transcript is the answer, never a duplicate draft', () => {
    const s = runStateFromSnapshotRun(baseRun({ status: 'completed', last_seq: 9 }), 9);
    expect(s.phase).toBe('completed');
    expect(s.committed).toBe(true);
    expect(s.streamedText).toBe('');
    expect(s.watermark).toBe(9);
  });

  it('the terminal failure states stay honest (class/detail ride the record)', () => {
    const failed = runStateFromSnapshotRun(
      baseRun({
        status: 'failed',
        last_seq: 3,
        failure_class: 'provider_timeout',
        failure_detail: 'no answer',
      }),
      3,
    );
    expect(failed.phase).toBe('failed');
    expect(failed.committed).toBe(false);
    expect(failed.failureClass).toBe('provider_timeout');
    expect(failed.failureDetail).toBe('no answer');

    expect(runStateFromSnapshotRun(baseRun({ status: 'cancelled' })).phase).toBe('cancelled');
    expect(runStateFromSnapshotRun(baseRun({ status: 'interrupted' })).phase).toBe('interrupted');
  });

  it('the M4 safety record rides the run DTO (notices survive a reopen)', () => {
    const s = runStateFromSnapshotRun(
      baseRun({
        status: 'completed',
        hard_stops: [{ rule_id: 'saf-17', title: 'T', notice: 'N' }],
        warnings: [{ rule_id: 'mon-07', title: 'W', detail: 'D' }],
        warnings_acknowledged_at: '2026-12-31T00:00:00Z',
      }),
    );
    expect(s.hardStops).toEqual([{ ruleId: 'saf-17', title: 'T', notice: 'N' }]);
    expect(s.warnings).toEqual([{ ruleId: 'mon-07', title: 'W', detail: 'D' }]);
    expect(s.warningsAcknowledgedAt).toBe('2026-12-31T00:00:00Z');
  });

  it('the resume cursor overrides the run record as the watermark basis', () => {
    const s = runStateFromSnapshotRun(baseRun({ status: 'running', last_seq: 9 }), 5);
    expect(s.watermark).toBe(5);
  });
});
