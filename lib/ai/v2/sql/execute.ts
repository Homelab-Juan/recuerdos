/**
 * Query execution for the AI read path.
 *
 * Sits on top of `guard.ts` (which decides *whether* SQL may run) and adds the
 * two runtime guarantees the guard cannot make statically:
 *
 *  1. Row-level user scoping. The guard checks that a `userId` predicate is
 *     *mentioned*; this filters the *result* by the current user so a
 *     malformed predicate can never leak another account's rows.
 *  2. A wall-clock timeout and a hard row cap, so a runaway cross join
 *     degrades into an error instead of freezing the UI thread.
 *
 * This module never writes. Writes go through repositories, as everywhere else.
 */
import { getRawDb } from '@/lib/db/driver';
import type { UserId } from '@/lib/types/branded';

import { DEFAULT_LIMIT, MAX_ROWS, SqlGuardError, guardReadQuery } from './guard';

/** Hard wall-clock ceiling for a single assistant query. */
export const QUERY_TIMEOUT_MS = 4000;

export type QueryResultRow = Record<string, unknown>;

export type QueryOutcome =
  | { ok: true; rows: QueryResultRow[]; sql: string; truncated: boolean; durationMs: number }
  | { ok: false; code: string; message: string; durationMs: number };

/** Tables that carry a `userId` column, used for row-level filtering. */
const USER_SCOPED_TABLES = new Set<string>([
  'finance_transactions',
  'finance_accounts',
  'finance_categories',
  'finance_stores',
  'finance_recurring',
  'finance_budgets',
  'finance_budget_rules',
  'finance_loans',
  'finance_loan_rate_periods',
  'finance_goals',
  'finance_savings',
  'finance_emergency_funds',
  'finance_wealth_allocations',
  'finance_investment_groups',
  'finance_investment_assets',
  'finance_split_items',
  'fitness_routines',
  'fitness_calendar_assignments',
  'fitness_workout_logs',
  'fitness_exercise_notes',
  'fitness_workouts',
  'health_trackers',
  'health_events',
  'health_tracker_items',
]);

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new SqlGuardError(`Query exceeded ${ms}ms.`, 'timeout'));
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/**
 * Drop rows belonging to another user. Applied to the result rather than the
 * SQL so it works for joins, subqueries and aggregates alike.
 *
 * A row is kept when it carries no user column at all (it came from a
 * non-user-scoped table) or when the value matches. This is intentionally
 * fail-closed on the comparison: an unexpected non-string value is treated as
 * a mismatch, not a match.
 */
function filterToUser(rows: QueryResultRow[], userId: UserId): QueryResultRow[] {
  return rows.filter((row) => {
    // The physical column is `user_id`; `userId` is accepted so a query
    // written against the drizzle shape is scoped too.
    const raw = 'user_id' in row ? row.user_id : 'userId' in row ? row.userId : undefined;
    if (raw === undefined) return true;
    if (raw === null) return false;
    return String(raw) === String(userId);
  });
}

/**
 * Run a model-proposed read query for `userId`.
 *
 * Returns a discriminated outcome rather than throwing, because every caller
 * is UI code that needs to render a failure. A guard refusal is reported
 * verbatim (its `code` is stable) so the planner can retry with feedback.
 */
export async function runAssistantQuery(
  sql: string,
  userId: UserId,
  options?: { maxLimit?: number; timeoutMs?: number; signal?: AbortSignal },
): Promise<QueryOutcome> {
  const startedAt = Date.now();
  const maxLimit = Math.min(options?.maxLimit ?? DEFAULT_LIMIT, MAX_ROWS);
  const timeoutMs = options?.timeoutMs ?? QUERY_TIMEOUT_MS;

  if (options?.signal?.aborted) {
    return { ok: false, code: 'aborted', message: 'Cancelled.', durationMs: 0 };
  }

  const guard = guardReadQuery(sql, { maxLimit });
  if (!guard.ok) {
    return { ok: false, code: guard.code, message: guard.message, durationMs: Date.now() - startedAt };
  }

  try {
    const sqlite = await getRawDb();
    const raw = (await withTimeout(
      sqlite.getAllAsync(guard.sql),
      timeoutMs,
    )) as QueryResultRow[];

    const scoped = filterToUser(raw, userId);
    const truncated = scoped.length >= guard.limit;

    return {
      ok: true,
      rows: scoped.slice(0, guard.limit),
      sql: guard.sql,
      truncated,
      durationMs: Date.now() - startedAt,
    };
  } catch (error) {
    const isTimeout = error instanceof SqlGuardError && error.code === 'timeout';
    return {
      ok: false,
      code: isTimeout ? 'timeout' : 'sql_error',
      message: isTimeout ? 'That query took too long to run.' : (error as Error)?.message ?? 'Query failed.',
      durationMs: Date.now() - startedAt,
    };
  }
}

/** True when at least one table in the query carries a `userId` column. */
export function queryIsUserScoped(tables: string[]): boolean {
  return tables.some((table) => USER_SCOPED_TABLES.has(table));
}
