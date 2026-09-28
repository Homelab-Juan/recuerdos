import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setLocale, t } from '@/i18n';

// `memory.ts` reaches SQLite through this module; the replies never query, so
// the driver it pulls in is stubbed out rather than loaded in the test env.
vi.mock('../sql/execute', () => ({
  runAssistantQuery: vi.fn(async () => ({
    ok: false,
    code: 'sql_error',
    message: 'not called',
    durationMs: 0,
  })),
}));

import { detectConversationalIntent } from './intents';
import type { ConversationalIntent } from './intents';
import { emptyProfile } from './memory';
import type { Note, UserProfile } from './memory';
import { MAX_REPLY_SENTENCES, composeReply, countSentences, introducesNewFigures } from './replies';
import type { ReplyProvider } from './replies';

const NOW = new Date('2026-09-28T20:00:00.000Z');

beforeEach(() => setLocale('en'));
afterEach(() => setLocale('es'));

function intent(text: string): ConversationalIntent {
  const detected = detectConversationalIntent(text, { now: NOW, locale: 'en-GB' });
  if (!detected) throw new Error(`"${text}" is not a conversational intent`);
  return detected;
}

function profile(overrides: Partial<UserProfile['facts']> = {}): UserProfile {
  return {
    ...emptyProfile('user-1', NOW),
    facts: { ...emptyProfile('user-1', NOW).facts, ...overrides },
    missing: [],
  };
}

/** The profile behind the reply the product description asks for. */
const ACTIVE: UserProfile = profile({
  workoutsLast30Days: 9,
  avgWorkoutMinutes: 37,
  daysSinceLastWorkout: 9,
  weekendSessions: 6,
  strengthGapDays: 9,
  todayWorkouts: 0,
  topCategory: 'Groceries',
  topCategoryShare: 0.31,
  avgDailySpend: 42.5,
  todaySpend: 0,
  weightKg: 82.4,
  weightDeltaKg: -1.6,
  avgSteps: 7_100,
  todaySteps: 0,
});

const KNEE_NOTE: Note = {
  id: 'n1',
  text: 'my knee hurts after running',
  kind: 'health',
  tags: ['knee', 'pain', 'run'],
  createdAt: '2026-09-20T10:00:00.000Z',
};

function figures(text: string): string[] {
  return [...text.matchAll(/\d[\d.,]*/g)].map((match) => match[0]);
}

describe('replies — specificity from the profile', () => {
  it('answers the product example with facts, not adjectives', async () => {
    const reply = await composeReply(intent('I want to work out today'), ACTIVE);
    expect(reply.source).toBe('rules');
    expect(reply.text).toContain('37 minutes');
    expect(reply.text).toContain('6 of your 9 sessions');
    expect(reply.text).toContain('9 days ago');
    for (const fact of ['avgWorkoutMinutes', 'weekendSessions', 'strengthGapDays']) {
      expect(reply.facts).toContain(fact);
    }
    expect(reply.facts).toHaveLength(4); // plus workoutsLast30Days
  });

  it('grows the reply to three sentences at most', async () => {
    for (const text of [
      'hey',
      'I want to work out today',
      'I feel tired',
      'how was my day?',
      'how are you?',
      'what can you do?',
      'thanks!',
      'what should I eat?',
    ]) {
      const reply = await composeReply(intent(text), ACTIVE);
      expect(countSentences(reply.text), `${text} → ${reply.text}`).toBeGreaterThan(0);
      expect(countSentences(reply.text), `${text} → ${reply.text}`).toBeLessThanOrEqual(
        MAX_REPLY_SENTENCES,
      );
    }
  });

  it('greets using the gap since the last session', async () => {
    const reply = await composeReply(intent('hey'), ACTIVE);
    expect(reply.text).toContain('9 days');
    expect(reply.facts).toEqual(['daysSinceLastWorkout']);
  });

  it('greets honestly when there is no training to talk about', async () => {
    const reply = await composeReply(intent('hey'), emptyProfile('user-1', NOW));
    expect(reply.text).toBe(t('ai.coach.greeting_cold'));
    expect(reply.facts).toEqual([]);
  });

  it('names the biggest expense when the user asks what to eat', async () => {
    const reply = await composeReply(intent('what should I eat?'), ACTIVE);
    expect(reply.text).toContain('Groceries');
    expect(reply.text).toContain('31%');
  });

  it('cites the step average for a health plan', async () => {
    const reply = await composeReply(intent('I want to sleep better'), profile({ avgSteps: 7_100 }));
    expect(reply.text).toContain('7,100');
  });

  it('summarises only what today actually has', async () => {
    const reply = await composeReply(
      intent('how was my day?'),
      profile({ todayWorkouts: 1, todaySteps: 6_240, todaySpend: 43.5 }),
    );
    expect(reply.text).toContain('1 session,');
    expect(reply.text).toContain('6,240');
    expect(reply.text).toContain('€43.50');
    expect(reply.facts).toEqual(['todayWorkouts', 'todaySteps', 'todaySpend']);
  });

  it('uses the singular for a single session today', async () => {
    const reply = await composeReply(intent('how was my day?'), profile({ todayWorkouts: 1 }));
    expect(reply.text).toBe(t('ai.coach.reflection_lead', { summary: t('ai.coach.reflection_workouts_today_one') }));
  });

  it('says nothing landed today instead of inventing a summary', async () => {
    const reply = await composeReply(
      intent('how was my day?'),
      profile({ todayWorkouts: 0, todaySteps: 0, todaySpend: 0, workoutsLast30Days: 9 }),
    );
    // The only figure is the 30-day count; nothing about today is made up.
    expect(figures(reply.text)).toEqual(['9']);
  });

  it('reports an empty day with no figures at all', async () => {
    const reply = await composeReply(
      intent('how was my day?'),
      profile({ todayWorkouts: 0, todaySteps: 0, todaySpend: 0 }),
    );
    expect(reply.text).toBe(t('ai.coach.reflection_empty'));
    expect(figures(reply.text)).toEqual([]);
  });

  it('answers a motivational turn with the session count', async () => {
    const reply = await composeReply(intent('I feel tired'), ACTIVE);
    expect(reply.text).toContain('9 sessions');
  });

  it('acknowledges a stored note in a plan', async () => {
    const reply = await composeReply(intent('I want to go running tomorrow'), ACTIVE, [KNEE_NOTE]);
    expect(reply.text).toContain('my knee hurts after running');
  });

  it('ignores a note about something else', async () => {
    const other: Note = { ...KNEE_NOTE, id: 'n2', text: 'the office is cold', tags: ['tired'] };
    const reply = await composeReply(intent('I want to work out today'), ACTIVE, [other]);
    expect(reply.text).not.toContain('the office is cold');
  });

  it('echoes the resolved question for a follow-up', async () => {
    const detected = detectConversationalIntent('and by category?', {
      now: NOW,
      history: [{ question: 'spending trend this week', sql: 'SELECT 1' }],
    });
    const reply = await composeReply(
      { ...detected!, slots: { ...detected!.slots, resolvedQuestion: 'spending trend by category' } },
      ACTIVE,
    );
    expect(reply.resolvedQuestion).toBe('spending trend by category');
    expect(reply.text).toContain('spending trend by category');
  });
});

describe('replies — the honesty floor', () => {
  it('refuses to plan from an empty profile', async () => {
    const reply = await composeReply(intent('I want to work out today'), emptyProfile('user-1', NOW));
    expect(reply.text).toBe(t('ai.coach.no_data'));
    expect(reply.facts).toEqual([]);
  });

  it('cites no figure that is not in the profile', async () => {
    const cases = [
      intent('I want to work out today'),
      intent('hey'),
      intent('I feel tired'),
      intent('how was my day?'),
      intent('what should I eat?'),
      intent('how are you?'),
    ];
    const known = new Set([
      ...figures(String(ACTIVE.facts.workoutsLast30Days)),
      ...figures(String(ACTIVE.facts.avgWorkoutMinutes)),
      ...figures(String(ACTIVE.facts.daysSinceLastWorkout)),
      ...figures(String(ACTIVE.facts.weekendSessions)),
      ...figures(String(ACTIVE.facts.strengthGapDays)),
      ...figures(String(ACTIVE.facts.todayWorkouts)),
      ...figures(String(ACTIVE.facts.topCategoryShare ?? 0)),
      ...figures(String(ACTIVE.facts.avgSteps)),
      ...figures(String(ACTIVE.facts.weightKg)),
      ...figures(String(ACTIVE.facts.weightDeltaKg)),
      // The suggested session length, which is a proposal and not a claim.
      '30',
      // A share is stored as a ratio and shown as a percentage.
      String(Math.round((ACTIVE.facts.topCategoryShare ?? 0) * 100)),
    ]);
    for (const detected of cases) {
      const reply = await composeReply(detected, ACTIVE);
      for (const figure of figures(reply.text)) {
        const normalized = figure.replace(/,/g, '').replace(/\.$/, '');
        if (known.has(figure) || known.has(normalized)) continue;
        throw new Error(`reply for ${detected.kind} cites ${figure}, which is not in the profile: ${reply.text}`);
      }
    }
  });

  it('falls back to the suggested session length when there is no average', async () => {
    const reply = await composeReply(
      intent('I want to work out today'),
      profile({ workoutsLast30Days: 2, daysSinceLastWorkout: 1 }),
    );
    expect(reply.text).toContain('30 minutes');
    expect(reply.facts).toEqual([]);
  });
});

describe('replies — model path', () => {
  const phrasing = (text: string): ReplyProvider => ({
    id: 'test',
    available: true,
    phrase: vi.fn(async () => text),
  });

  it('uses a provider to phrase the draft', async () => {
    const reply = await composeReply(intent('I feel tired'), ACTIVE, [], phrasing('Nine sessions in a month. Come on.'));
    expect(reply.source).toBe('model');
    expect(reply.text).toBe('Nine sessions in a month. Come on.');
  });

  it('rejects a phrasing that invents a figure', async () => {
    const reply = await composeReply(
      intent('I feel tired'),
      ACTIVE,
      [],
      phrasing('You have trained 47 times this month.'),
    );
    expect(reply.source).toBe('rules');
    expect(reply.text).toContain('9 sessions');
  });

  it('rejects a phrasing that invents a figure written as a word', async () => {
    const reply = await composeReply(intent('I feel tired'), ACTIVE, [], phrasing('You trained forty times.'));
    expect(reply.source).toBe('rules');
  });

  it('keeps the draft when the provider throws', async () => {
    const provider: ReplyProvider = {
      available: true,
      phrase: vi.fn(async () => {
        throw new Error('offline');
      }),
    };
    const reply = await composeReply(intent('I feel tired'), ACTIVE, [], provider);
    expect(reply.source).toBe('rules');
  });

  it('keeps the draft for an unavailable provider', async () => {
    const reply = await composeReply(intent('I feel tired'), ACTIVE, [], { available: false, phrase: vi.fn() });
    expect(reply.source).toBe('rules');
  });

  it('keeps the draft for an empty or non-string phrasing', async () => {
    expect((await composeReply(intent('I feel tired'), ACTIVE, [], phrasing('   '))).source).toBe('rules');
    expect((await composeReply(intent('I feel tired'), ACTIVE, [], phrasing(null as never))).source).toBe('rules');
  });

  it('rejects a phrasing that runs on past three sentences', async () => {
    const long = 'One. Two. Three. Four. Five.';
    const reply = await composeReply(intent('I feel tired'), ACTIVE, [], phrasing(long));
    expect(reply.source).toBe('rules');
  });

  it('never sends a stored note to the provider', async () => {
    const phrase = vi.fn(async (input: { draft: string }) => input.draft);
    const reply = await composeReply(intent('I want to go running'), ACTIVE, [KNEE_NOTE], { available: true, phrase });
    expect(phrase).not.toHaveBeenCalled();
    expect(reply.source).toBe('rules');
    expect(reply.text).toContain('my knee hurts after running');
  });

  it('passes the draft and the fact list, and nothing else', async () => {
    const phrase = vi.fn(async (input: { draft: string; facts: string[] }) => input.draft);
    await composeReply(intent('hey'), ACTIVE, [], { available: true, phrase });
    expect(phrase).toHaveBeenCalledWith({ draft: expect.any(String), facts: ['daysSinceLastWorkout'] });
  });
});

describe('replies — sentence counting', () => {
  it('does not split on a decimal point', () => {
    expect(countSentences('That is €43.50 today.')).toBe(1);
    expect(countSentences('One. Two.')).toBe(2);
    expect(countSentences('')).toBe(0);
  });
});

describe('replies — figure guard', () => {
  it('allows a figure the draft already had', () => {
    expect(introducesNewFigures('You have 9 sessions.', 'Nine sessions. Keep it up.')).toBe(false);
    expect(introducesNewFigures('That is €43.50 today.', '€43.50 today, well spent.')).toBe(false);
  });

  it('rejects an unseen figure', () => {
    expect(introducesNewFigures('You have 9 sessions.', 'You have 10 sessions.')).toBe(true);
    expect(introducesNewFigures('Nothing today.', 'You did 3 workouts.')).toBe(true);
  });

  it('treats a thousands separator as the same figure', () => {
    expect(introducesNewFigures('That is 6240 steps.', 'That is 6,240 steps.')).toBe(false);
  });
});
