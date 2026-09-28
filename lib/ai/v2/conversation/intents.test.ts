import { describe, expect, it } from 'vitest';

import {
  type ConversationalContext,
  type ConversationalIntent,
  detectConversationalIntent,
  listConversationalIntents,
  noteFromIntent,
  bodyPartTag,
} from './intents';
import type { ConversationTurn } from './followUps';

const MORNING = new Date('2026-09-28T09:00:00.000Z'); // a Monday
const EVENING = new Date('2026-09-28T20:00:00.000Z');

function ctx(overrides: Partial<ConversationalContext> = {}): ConversationalContext {
  return { now: MORNING, locale: 'es-ES', ...overrides };
}

function detect(text: string, overrides: Partial<ConversationalContext> = {}) {
  return detectConversationalIntent(text, ctx(overrides));
}

const HISTORY: ConversationTurn[] = [
  {
    question: 'how much did I spend this week',
    answer: 'You spent 120 € this week.',
    sql: "SELECT day_key AS bucket, COALESCE(SUM(ABS(amount)), 0) AS total FROM finance_transactions WHERE user_id = 'u1' AND kind = 'expense' AND day_key >= '2026-09-28' AND day_key < '2026-10-05' GROUP BY day_key ORDER BY bucket",
    intentKind: 'spendTrend',
  },
];

describe('conversation intents — detection', () => {
  it.each([
    ['hey', 'greeting'],
    ['buenas tardes', 'greeting'],
    ['hello there', 'greeting'],
    ['how are you?', 'howAreYou'],
    ['cómo vas?', 'howAreYou'],
    ['what can you do?', 'capabilities'],
    ['¿qué sabes hacer?', 'capabilities'],
    ['gracias!', 'affirmation'],
    ['vale, perfecto', 'affirmation'],
    ['I feel tired', 'motivation'],
    ['me siento sin fuerzas', 'motivation'],
    ['I want to quit', 'motivation'],
    ['my knee hurts', 'motivation'],
    ['how was my day?', 'reflection'],
    ['¿cómo ha ido el día?', 'reflection'],
  ])('detects %s as %s', (text, expected) => {
    expect(detect(text)?.kind).toBe(expected);
  });

  it('detects the product example as a plan request', () => {
    const intent = detect('I want to work out today');
    expect(intent?.kind).toBe('planRequest');
    expect(intent?.slots.activity).toBe('other');
    expect(intent?.slots.domain).toBe('fitness');
    expect(intent?.slots.timeframe).toBe('today');
  });

  it.each([
    ['help me plan my week', undefined],
    ['ayúdame a organizar mi semana', undefined],
    ['qué debería comer hoy', 'finance'],
  ])('detects %s as a plan request', (text, domain) => {
    const intent = detect(text);
    expect(intent?.kind).toBe('planRequest');
    if (domain) expect(intent?.slots.domain).toBe(domain);
  });

  it('prefers planning over a soft domain noun', () => {
    // "workout" is the data planner's vocabulary, but "help me plan" is coaching.
    expect(detect('help me plan my workout week')?.kind).toBe('planRequest');
  });

  it('hands a soft domain noun without a planning marker back to the planner', () => {
    expect(detect('how many workouts this month')).toBeNull();
    expect(detect('cuántos entrenamientos este mes')).toBeNull();
  });

  it('hands a hard analytical question to the data planner even with a greeting', () => {
    expect(detect('hi, how much did I spend this week')).toBeNull();
    expect(detect('hola, ¿cuánto he gastado?')).toBeNull();
    expect(detect('how many steps today')).toBeNull();
    expect(detect('am I over budget')).toBeNull();
  });

  it('returns null for a question with no conversational signal', () => {
    expect(detect('what is the meaning of life')).toBeNull();
    expect(detect('   ')).toBeNull();
  });

  it('reads a self-disclosure as small talk, not a question', () => {
    expect(detect('I had a big dinner last night')?.kind).toBe('smallTalk');
  });

  it('always reports a confidence between 0 and 1', () => {
    for (const text of ['hey', 'what can you do?', 'I feel tired', 'I want to work out today']) {
      const intent = detect(text);
      expect(intent).not.toBeNull();
      expect(intent!.confidence).toBeGreaterThan(0);
      expect(intent!.confidence).toBeLessThanOrEqual(1);
    }
  });

  it('ranks a specific intent above a generic one', () => {
    // Matches both the greeting opener and the motivation pattern.
    const intent = detect('hey, I feel tired');
    expect(intent?.kind).toBe('motivation');
  });
});

describe('conversation intents — slots', () => {
  it('extracts a specific activity', () => {
    expect(detect('I want to go running tomorrow')?.slots.activity).toBe('run');
    expect(detect('quiero ir al gimnasio')?.slots.activity).toBe('gym');
    expect(detect('me apetece nadar')?.slots.activity).toBe('swim');
    expect(detect('quiero hacer pesas')?.slots.activity).toBe('strength');
  });

  it('prefers strength over cardio when both words appear', () => {
    expect(detect('I want to lift weights and do some cardio')?.slots.activity).toBe('strength');
  });

  it('maps a Spanish body part to the English tag', () => {
    const intent = detect('me duele la rodilla');
    expect(intent?.slots.bodyPart).toBe('knee');
    expect(bodyPartTag('rodilla')).toBe('knee');
    expect(bodyPartTag('knee')).toBe('knee');
    expect(bodyPartTag('shoe')).toBeNull();
  });

  it('extracts the mood', () => {
    expect(detect('I feel exhausted')?.slots.mood).toBe('tired');
    expect(detect('estoy desmotivado')?.slots.mood).toBe('low');
    expect(detect('my back hurts')?.slots.mood).toBe('pain');
  });

  it('reuses the planner window parser for the timeframe', () => {
    expect(detect('I want to work out this week')?.slots.timeframe).toBe('this week');
    expect(detect('quiero entrenar esta semana')?.slots.timeframe).toBe('this week');
    expect(detect('I want to work out tomorrow')?.slots.timeframe).toBe('tomorrow');
  });
});

describe('conversation intents — clock injection', () => {
  it('reads a bare mention of today as a review in the evening', () => {
    expect(detect('today', { now: EVENING })?.kind).toBe('reflection');
  });

  it('does not read it as a review in the morning', () => {
    expect(detect('today', { now: MORNING })).toBeNull();
  });

  it('always reads an explicit day review as a reflection', () => {
    expect(detect('how was my day?', { now: MORNING })?.kind).toBe('reflection');
  });
});

describe('conversation intents — follow-up gating', () => {
  it('detects a continuation only when there is history', () => {
    expect(detect('and by category?', { history: HISTORY })?.kind).toBe('followUp');
    expect(detect('and by category?')).toBeNull();
  });

  it('keeps the analytical veto for a fresh subject', () => {
    // "why" is a follow-up opener, but the turn names its own subject.
    expect(detect('why did my spending go up?', { history: HISTORY })).toBeNull();
  });

  it('detects a bare anaphoric question as a follow-up', () => {
    expect(detect('why is that?', { history: HISTORY })?.kind).toBe('followUp');
  });
});

describe('conversation intents — note seeds', () => {
  const intent = (text: string): ConversationalIntent | null => detect(text);

  it('keeps what the user said about their body', () => {
    const seed = noteFromIntent('my knee hurts today', intent('my knee hurts today')!);
    expect(seed).toEqual({ text: 'my knee hurts today', kind: 'health', tags: ['knee', 'pain'] });
  });

  it('keeps a state disclosure as a constraint', () => {
    const seed = noteFromIntent('I feel tired all week', intent('I feel tired all week')!);
    expect(seed?.kind).toBe('constraint');
    expect(seed?.tags).toContain('tired');
  });

  it('does not store anything from a greeting or a plan', () => {
    expect(noteFromIntent('hey', intent('hey')!)).toBeNull();
    expect(noteFromIntent('I want to work out today', intent('I want to work out today')!)).toBeNull();
  });
});

describe('conversation intents — manifest', () => {
  it('every advertised example detects as advertised', () => {
    for (const { kind, example } of listConversationalIntents()) {
      const history = kind === 'followUp' ? HISTORY : [];
      const detected = detect(example, { history });
      expect(detected?.kind, `${example} should be ${kind}`).toBe(kind);
    }
  });
});
