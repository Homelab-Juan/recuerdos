import { describe, expect, it } from 'vitest';

import {
  conversationReducer,
  initialConversation,
  type ChatTurn,
  type Conversation,
} from './conversationState';

function turn(overrides: Partial<ChatTurn> = {}): ChatTurn {
  return {
    id: 'turn-1',
    question: 'How much did I spend this week?',
    answer: '',
    status: 'idle',
    source: 'rules',
    refinements: [],
    ...overrides,
  };
}

const withTurns = (turns: ChatTurn[]): Conversation => ({ ...initialConversation, turns });

describe('conversationReducer', () => {
  it('appends a turn and marks the conversation busy', () => {
    const state = conversationReducer(initialConversation, { type: 'ask', turn: turn() });
    expect(state.turns).toHaveLength(1);
    expect(state.busy).toBe(true);
  });

  it('patches one turn in place and leaves the others alone', () => {
    const state = withTurns([turn({ id: 'a' }), turn({ id: 'b' })]);
    const next = conversationReducer(state, {
      type: 'update',
      id: 'b',
      patch: { answer: '120,00 €', status: 'idle', spec: { id: 'v', title: 'S', blocks: [] } },
    });

    expect(next.turns[0]).toBe(state.turns[0]);
    expect(next.turns[1]?.answer).toBe('120,00 €');
    expect(next.turns[1]?.spec?.title).toBe('S');
  });

  it('patches the coaching fields without disturbing the data ones', () => {
    const state = withTurns([turn({ answer: 'view prose', sql: 'SELECT 1' })]);
    const next = conversationReducer(state, {
      type: 'update',
      id: 'turn-1',
      patch: {
        kind: 'mixed',
        reply: 'Coach here.',
        replyFacts: ['workoutsLast30Days'],
        engine: { kind: 'rules', id: 'rules', label: 'On-device rules' },
      },
    });

    const updated = next.turns[0]!;
    expect(updated.reply).toBe('Coach here.');
    expect(updated.replyFacts).toEqual(['workoutsLast30Days']);
    expect(updated.kind).toBe('mixed');
    expect(updated.answer).toBe('view prose');
    expect(updated.sql).toBe('SELECT 1');
  });

  it('toggles busy without touching the turns', () => {
    const state = withTurns([turn()]);
    const next = conversationReducer(state, { type: 'busy', busy: true });
    expect(next.busy).toBe(true);
    expect(next.turns).toBe(state.turns);
  });

  it('clears the turns on reset but keeps the provider label', () => {
    const state: Conversation = { turns: [turn()], busy: true, providerLabel: 'llama-rn' };
    const next = conversationReducer(state, { type: 'reset' });
    expect(next.turns).toEqual([]);
    expect(next.busy).toBe(false);
    expect(next.providerLabel).toBe('llama-rn');
  });

  it('records the provider label', () => {
    const next = conversationReducer(initialConversation, { type: 'provider', label: 'cloud:home' });
    expect(next.providerLabel).toBe('cloud:home');
  });

  it('ignores an unknown action and an update to a turn that is gone', () => {
    const state = withTurns([turn({ id: 'a' })]);
    expect(conversationReducer(state, { type: 'nope' } as never)).toBe(state);
    const next = conversationReducer(state, { type: 'update', id: 'missing', patch: { answer: 'x' } });
    expect(next.turns[0]?.answer).toBe('');
  });

  it('accepts a turn carrying only the legacy fields', () => {
    // Anything persisted before the coaching layer has to keep rendering.
    const legacy: ChatTurn = {
      id: 'old',
      question: 'q',
      answer: 'a',
      status: 'idle',
      source: 'rules',
      refinements: [],
    };
    const state = conversationReducer(initialConversation, { type: 'ask', turn: legacy });
    expect(state.turns[0]).toEqual(legacy);
  });
});
