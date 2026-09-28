/**
 * Conversational coaching layer.
 *
 * Four pure-ish pieces the assistant's turn pipeline can call in order:
 *
 *  1. `intents.ts`    — classify a turn, or return `null` to leave it to the
 *                       data planner.
 *  2. `memory.ts`     — facts from the user's own data (one guarded query each)
 *                       plus the notes they said out loud.
 *  3. `followUps.ts`  — resolve "and by category?" against the previous turn,
 *                       reusing its SQL where that is provably safe.
 *  4. `replies.ts`    — compose a short, warm reply that only cites the profile.
 */
export {
  type ActivitySlot,
  type ConversationalContext,
  type ConversationalDomain,
  type ConversationalIntent,
  type ConversationalIntentKind,
  type ConversationalSlots,
  bodyPartTag,
  detectConversationalIntent,
  listConversationalIntents,
  noteFromIntent,
  type NoteSeed,
} from './intents';

export {
  type ConversationTurn,
  FOLLOW_UP_MAX_WORDS,
  type FollowUpResolution,
  looksLikeFollowUp,
  resolveFollowUp,
} from './followUps';

export {
  DEFAULT_RECALL_LIMIT,
  EMPTY_FACTS,
  MAX_NOTES,
  MAX_NOTE_CHARS,
  MAX_STORED_NOTE_CHARS,
  type Note,
  type NoteInput,
  type NoteKind,
  type ProfileFactKey,
  type ProfileFacts,
  type UserProfile,
  buildUserProfile,
  emptyProfile,
  forgetNote,
  hasFact,
  isEmptyProfile,
  noteMatchesTags,
  recallNotes,
  recallNotesByTag,
  rememberNote,
} from './memory';

export {
  type CoachReply,
  type ReplyProvider,
  FALLBACK_SESSION_MINUTES,
  MAX_REPLY_SENTENCES,
  composeReply,
  countSentences,
  introducesNewFigures,
} from './replies';
