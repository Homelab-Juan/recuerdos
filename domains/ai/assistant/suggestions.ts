/**
 * Follow-up chips.
 *
 * Derived, never hand-written: a chip is only offered when the thing it asks for
 * is actually reachable from the turn that just resolved. A regrouping is offered
 * only when the turn's own SQL has the column or the join that regrouping needs,
 * because offering "and by category?" on a query with no `finance_categories`
 * join would be offering a follow-up that has to be thrown away and re-planned.
 *
 * Pure and clock-injected so the chips are assertable.
 */
import { listConversationalIntents } from '@/lib/ai/v2/conversation/intents';
import { t } from '@/i18n';
import { listSupportedIntents } from '@/lib/ai/v2/planner/deterministic';

export type Suggestion = {
  /** Stable within a turn, and the testID suffix. */
  id: string;
  /** The intent this chip would route to, for testIDs and debugging. */
  kind: string;
  /** The question as it is sent. */
  label: string;
  /** Which layer the chip belongs to. */
  origin: 'data' | 'coach';
};

export type SuggestionInput = {
  /** The turn that just resolved, successful. */
  question: string;
  /** Its SQL, when it produced a view. */
  sql?: string;
  /** Whether it produced a view at all. */
  hasView: boolean;
  /** Whether it produced coach prose. */
  hasReply: boolean;
  /** Every question already asked, oldest first. */
  history: string[];
  now: Date;
};

const MAX_CHIPS = 4;

/** Regroupings the current query can actually absorb. */
const REGROUPINGS = [
  { id: 'byCategory', table: 'finance_categories', already: /GROUP\s+BY\s+category/i, labelKey: 'ai.followup_regroup_category' },
  { id: 'byStore', table: 'finance_stores', already: /GROUP\s+BY\s+store/i, labelKey: 'ai.followup_regroup_store' },
  { id: 'byDay', column: 'day_key', already: /GROUP\s+BY\s+day_key/i, labelKey: 'ai.followup_regroup_day' },
  { id: 'byMonth', column: 'day_key', already: /GROUP\s+BY\s+substr\(\s*day_key/i, labelKey: 'ai.followup_regroup_month' },
];

/** Read at call time so the chip follows the active locale. */
function regroupingLabel(id: (typeof REGROUPINGS)[number]['id']): string {
  const entry = REGROUPINGS.find((candidate) => candidate.id === id);
  return entry ? t(entry.labelKey) : id;
}

function isRegroupable(spec: { table?: string; column?: string; already: RegExp }, sql: string): boolean {
  if (spec.already.test(sql)) return false;
  if (spec.table) return new RegExp(`\\b${spec.table}\\b`, 'i').test(sql);
  if (spec.column) return new RegExp(`\\b${spec.column}\\b`, 'i').test(sql);
  return false;
}

/** Normalised form used to hide a chip for a question already answered. */
function fingerprint(text: string): string {
  return text
    .toLowerCase()
    .replace(/[?!.,;:]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Chips for a resolved turn. Empty for a failed turn: offering a next step after
 * an error sends the user further into the thing that just broke.
 *
 * Ordered by how close a chip stays to what just happened: a regrouping of this
 * view, then the coaching examples if the turn coached, then fresh data intents
 * to start a new thread. The planner's list is long enough to fill the row on its
 * own, so it is only ever the remainder.
 */
export function suggestionsForTurn(input: SuggestionInput): Suggestion[] {
  const asked = new Set(input.history.map(fingerprint));
  const chips: Suggestion[] = [];

  if (input.hasView && input.sql) {
    for (const regrouping of REGROUPINGS) {
      if (chips.length >= MAX_CHIPS) break;
      if (!isRegroupable(regrouping, input.sql)) continue;
      chips.push({ id: regrouping.id, kind: regrouping.id, label: regroupingLabel(regrouping.id), origin: 'data' });
    }
  }

  if (input.hasReply) {
    for (const intent of listConversationalIntents()) {
      if (chips.length >= MAX_CHIPS) break;
      if (chips.some((chip) => chip.id === intent.kind)) continue;
      if (asked.has(fingerprint(intent.example))) continue;
      chips.push({ id: intent.kind, kind: intent.kind, label: intent.example, origin: 'coach' });
    }
  }

  // A question the user has not asked yet, from the planner's own list, so a chip
  // can never advertise something the planner cannot answer.
  for (const intent of listSupportedIntents()) {
    if (chips.length >= MAX_CHIPS) break;
    if (asked.has(fingerprint(intent.example))) continue;
    if (chips.some((chip) => chip.id === intent.kind)) continue;
    chips.push({ id: intent.kind, kind: intent.kind, label: intent.example, origin: 'data' });
  }

  return chips;
}
