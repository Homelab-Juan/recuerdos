/**
 * Turn routing — which layer owns a turn, in the order they are allowed to claim
 * it.
 *
 * Deliberately pure and synchronous. Every precedence rule the conversation
 * needs is decided in one place, with the clock and the history handed in, so it
 * can be asserted without a database, a model or a renderer. The order is fixed
 * and is the whole point of the file:
 *
 *  1. **Follow-up resolution.** A short turn is read against the previous one, so
 *     "and by category?" inherits a subject instead of re-guessing it. Only ever
 *     consulted when the previous turn produced data — a coach reply has no SQL
 *     to inherit.
 *  2. **Conversational intent.** Greetings, plans, moods and reflections are
 *     claimed here. `intents.ts` already holds back a hard analytical marker, so
 *     "hi, how much did I spend?" charts instead of chatting.
 *  3. **Data planning.** Everything the coaching layer declined.
 *
 * A turn can be both. A follow-up gets an acknowledgement *and* the view, which
 * is the one case where the user said something conversational and wanted a
 * number at the same time.
 *
 * The safety rule that shapes `dataQuestion`: a turn that is not a follow-up
 * keeps its own text, verbatim. `resolveFollowUp` composes its question by
 * *inheriting* the previous subject, which is right for "and last month?" and
 * badly wrong for "how many steps this week" asked after a spending question.
 * Letting the non-follow-up path inherit would answer the previous question.
 */
import {
  detectConversationalIntent,
  type ConversationalContext,
  type ConversationalIntent,
} from '@/lib/ai/v2/conversation/intents';
import { resolveFollowUp, type ConversationTurn, type FollowUpResolution } from '@/lib/ai/v2/conversation/followUps';

export type TurnRouteKind = 'coaching' | 'data' | 'mixed';

export type TurnRoute = {
  kind: TurnRouteKind;
  /** The question the data layer should plan from. Verbatim unless resolved. */
  dataQuestion: string;
  /**
   * Guarded SQL inherited from a previous turn, when the resolver proved the
   * change expressible in it. `undefined` means "re-plan".
   */
  reuseSql?: string;
  /** Present when the coaching layer claimed the turn. */
  intent: ConversationalIntent | null;
  /** Whether a coach reply should accompany whatever else the turn produces. */
  wantsReply: boolean;
  /** Follow-up bookkeeping, for the turn's own record. */
  followUp: {
    isFollowUp: boolean;
    /** What the turn asked to change. Always populated for a follow-up. */
    transforms: string[];
    /** What could be rewritten in the previous SQL; a regrouping often cannot. */
    sqlTransforms: string[];
    sourceTurnIndex: number;
    reusedSql: boolean;
  } | null;
};

export type RouteInput = {
  question: string;
  /**
   * Previous turns, oldest first. Pass only the ones that produced data: the
   * resolver inherits the newest question it is given, and a coaching turn has
   * no subject worth inheriting.
   */
  history: ConversationTurn[];
  now: Date;
  locale?: string;
};

/** Resolves a follow-up, then decides who owns the turn. Never throws. */
export function routeTurn({ question, history, now, locale }: RouteInput): TurnRoute {
  const usableHistory = Array.isArray(history) ? history : [];
  const resolution: FollowUpResolution = resolveFollowUp(question, usableHistory, now);

  const context: ConversationalContext = {
    now,
    ...(locale ? { locale } : {}),
    history: usableHistory,
  };
  const intent = detectConversationalIntent(question, context);

  // The two predicates share a history and a normaliser, so they agree; the
  // resolver wins on ties because it is the one that owns the composed question.
  const isFollowUpShape = resolution.isFollowUp || intent?.kind === 'followUp';
  const dataQuestion = resolution.isFollowUp ? resolution.resolvedQuestion : question;

  const followUp = resolution.isFollowUp
    ? {
        isFollowUp: true,
        transforms: resolution.requestedTransforms,
        sqlTransforms: resolution.appliedTransforms,
        sourceTurnIndex: resolution.sourceTurnIndex,
        reusedSql: typeof resolution.reusedSql === 'string' && resolution.reusedSql.length > 0,
      }
    : null;

  const conversational = intent && intent.kind !== 'followUp' ? intent : null;

  if (isFollowUpShape) {
    return {
      kind: 'mixed',
      dataQuestion,
      ...(resolution.reusedSql ? { reuseSql: resolution.reusedSql } : {}),
      // The reply echoes what was understood, which is the only confirmation a
      // follow-up gets before its view lands.
      intent: intent
        ? { ...intent, slots: { ...intent.slots, resolvedQuestion: resolution.resolvedQuestion } }
        : null,
      wantsReply: true,
      followUp,
    };
  }

  if (conversational) {
    return { kind: 'coaching', dataQuestion: question, intent: conversational, wantsReply: true, followUp: null };
  }

  return { kind: 'data', dataQuestion: question, intent: null, wantsReply: false, followUp: null };
}

/**
 * A `reusedSql` is only safe to execute in place of a re-plan when the change
 * preserved the query's grain. A window or a top-N swap keeps the same SELECT
 * list and grouping, so the previous spec builder still applies. A dimension
 * regroup changes the grain, and the previous builder would then read the wrong
 * columns — so the resolved question is re-planned and the matching intent's
 * builder is used instead.
 */
export function canReuseSqlDirectly(followUp: TurnRoute['followUp']): boolean {
  if (!followUp?.reusedSql) return false;
  const REGROUPING = ['byCategory', 'byStore', 'byDay', 'byMonth'];
  return !followUp.transforms.some((transform) => REGROUPING.includes(transform));
}
