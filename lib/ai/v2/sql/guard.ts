/**
 * Read-only SQL guard for the AI query path.
 *
 * The model proposes SQL; this decides whether it may run. It is the only
 * place untrusted text becomes a database query, so it is deliberately
 * strict and deliberately small:
 *
 *  - exactly one statement, read-only (`SELECT` / `WITH`, never DML/DDL/PRAGMA)
 *  - every referenced table is on the allowlist
 *  - no comment obfuscation, no stacked statements, no semicolons mid-string
 *  - a `LIMIT` is always present (injected when the model omits it)
 *  - the user's own id must be enforced by the caller (see scope.ts)
 *
 * It is NOT a general SQL parser. Anything it cannot prove safe is rejected.
 * See docs/decisions/0005-ai-chat-view-generation.md.
 */

// ── Allowlist ─────────────────────────────────────────────────────────────────

/**
 * Tables the AI read path may touch. This is a subset of the app schema:
 * sync internals and anything auth/secret-bearing is excluded outright, not
 * merely "unused by the planner".
 */
export const AI_READABLE_TABLES = [
  'finance_transactions',
  'finance_accounts',
  'finance_categories',
  'finance_stores',
  'finance_recurring',
  'finance_budgets',
  'finance_budget_rules',
  'finance_loans',
  'finance_loan_rate_periods',
  'finance_monthly_summaries',
  'finance_goals',
  'finance_savings',
  'finance_emergency_funds',
  'finance_emergency_fund_allocations',
  'finance_wealth_allocations',
  'finance_investment_groups',
  'finance_investment_assets',
  'finance_split_items',
  'user_preferences',
  'fitness_routines',
  'fitness_exercises',
  'fitness_calendar_assignments',
  'fitness_workout_logs',
  'fitness_exercise_notes',
  'fitness_workouts',
  'health_trackers',
  'health_events',
  'health_tracker_items',
] as const;

export type AiReadableTable = (typeof AI_READABLE_TABLES)[number];

const ALLOWED = new Set<string>(AI_READABLE_TABLES);

/**
 * Tables whose rows are always scoped to the current user. The guard refuses
 * to run a query against one of these unless the SQL constrains the user —
 * this is a second line of defence behind `scope.ts`, not a replacement.
 */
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

// ── Limits ────────────────────────────────────────────────────────────────────

export const MAX_ROWS = 500;
/** Default cap when the model's SQL has no LIMIT. */
export const DEFAULT_LIMIT = 200;

export const SQL_GUARD_MAX_LENGTH = 4000;

// ── Errors ────────────────────────────────────────────────────────────────────

export class SqlGuardError extends Error {
  constructor(
    message: string,
    public readonly code: SqlGuardErrorCode,
  ) {
    super(message);
    this.name = 'SqlGuardError';
  }
}

export type SqlGuardErrorCode =
  | 'empty'
  | 'too_long'
  | 'not_read_only'
  | 'multiple_statements'
  | 'comment'
  | 'forbidden_keyword'
  | 'table_not_allowed'
  | 'unscoped_query'
  | 'bad_limit'
  /** Raised at runtime by the executor when a query exceeds its wall clock. */
  | 'timeout';

// ── Detection ─────────────────────────────────────────────────────────────────

/**
 * Keywords that can mutate, attach to, or exfiltrate via. Matched as whole
 * words against the SQL with string literals and identifiers blanked out, so a
 * column literally named `update` or a value containing "drop" cannot trip it.
 */
const FORBIDDEN_KEYWORDS = [
  'insert',
  'update',
  'delete',
  'drop',
  'alter',
  'create',
  'replace',
  'truncate',
  'attach',
  'detach',
  'pragma',
  'vacuum',
  'reindex',
  'begin',
  'commit',
  'rollback',
  'savepoint',
  'grant',
  'revoke',
  'load_extension',
  'readfile',
  'writefile',
  'edit',
  'fts3',
  'fts4',
  'fts5',
];

/** Remove quoted strings, bracketed/`` ` ``/double-quoted identifiers and
 *  numeric literals so keyword and table scanning cannot be fooled by data. */
function stripLiterals(sql: string): string {
  return sql
    .replace(/'(?:[^']|'')*'/g, "''")
    .replace(/"(?:[^"]|"")*"/g, '""')
    .replace(/`(?:[^`]|``)*`/g, '``')
    .replace(/\[[^\]]*\]/g, '[]')
    .replace(/\b0x[0-9a-fA-F]+\b/g, '0')
    .replace(/\b\d+(?:\.\d+)?\b/g, '0');
}

/** Split on semicolons that are not inside a string literal. */
function splitStatements(sql: string): string[] {
  const parts: string[] = [];
  let current = '';
  let inString: string | null = null;

  for (let i = 0; i < sql.length; i += 1) {
    const char = sql[i];
    if (inString) {
      current += char;
      if (char === inString) {
        // Doubled quote is an escaped quote, not a terminator.
        if (sql[i + 1] === inString) {
          current += sql[i + 1];
          i += 1;
        } else {
          inString = null;
        }
      }
      continue;
    }
    if (char === "'" || char === '"' || char === '`') {
      inString = char;
      current += char;
      continue;
    }
    if (char === ';') {
      parts.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  parts.push(current);
  return parts;
}

/**
 * Names bound by a leading CTE (`WITH foo AS (...)`). These are not tables and
 * must not be checked against the allowlist, or every CTE query is refused.
 *
 * Scans at paren-depth 0 relative to the `WITH` keyword so a column list or a
 * `SELECT a, b` inside the body cannot be mistaken for a CTE name. Literals
 * are already blanked in `stripped`, so commas in string data are not an issue.
 */
function extractCteNames(stripped: string): Set<string> {
  const names = new Set<string>();
  const withMatch = /\bwith\b/i.exec(stripped);
  if (!withMatch) return names;

  const body = stripped.slice(withMatch.index + withMatch[0].length);
  let depth = 0;
  // True right after a depth-0 comma, i.e. where another CTE name may start.
  let expectingName = true;

  for (let i = 0; i < body.length; i += 1) {
    const char = body[i];

    if (char === '(') {
      depth += 1;
      continue;
    }
    if (char === ')') {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (depth !== 0) continue;

    if (char === ',') {
      expectingName = true;
      continue;
    }

    if (expectingName) {
      // Optional RECURSIVE, then the name, an optional column list, then AS.
      const rest = body.slice(i);
      const nameMatch = /^(?:recursive\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*(?:\([^)]*\))?\s*\bas\b/i.exec(rest);
      if (nameMatch) {
        names.add(nameMatch[1].toLowerCase());
        // Skip past the matched name so its own letters are not rescanned.
        i += nameMatch[0].length - 1;
        expectingName = false;
        continue;
      }
      // Not a CTE header (e.g. whitespace, or a keyword we do not care about).
      if (!/\s/.test(char)) {
        expectingName = false;
      }
    }
  }

  return names;
}

/** Find `FROM`/`JOIN` targets plus any bare table mention. */
function extractTableReferences(stripped: string, cteNames: Set<string>): string[] {
  const found = new Set<string>();
  const fromJoin = /\b(?:from|join)\s+([A-Za-z_][A-Za-z0-9_]*)/gi;
  for (const match of stripped.matchAll(fromJoin)) {
    const name = match[1].toLowerCase();
    if (cteNames.has(name)) continue;
    found.add(name);
  }
  // Defence in depth: a table named in an `INTO` target, which is rejected
  // earlier as a forbidden keyword, but is collected here too so a future
  // change to that list cannot silently widen reach.
  const into = /\binto\s+([A-Za-z_][A-Za-z0-9_]*)/gi;
  for (const match of stripped.matchAll(into)) {
    found.add(match[1].toLowerCase());
  }
  return [...found];
}

/**
 * Read the caller's LIMIT from the ORIGINAL statement. Numeric literals are
 * blanked in the stripped copy, so the value has to come from the real text.
 */
function hasLimit(statement: string): boolean {
  return /\blimit\s+\d+\b/i.test(statement);
}

function readLimitValue(statement: string): number | null {
  const match = /\blimit\s+(\d+)/i.exec(statement);
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) ? value : null;
}

/** Remove a trailing `LIMIT n` / `LIMIT n OFFSET m` so we can re-append. */
function stripTrailingLimit(statement: string): string {
  return statement.replace(/\blimit\s+\d+(\s+offset\s+\d+)?\s*$/i, '').trimEnd();
}

// ── Guard ─────────────────────────────────────────────────────────────────────

export type GuardResult =
  | { ok: true; sql: string; limit: number; tables: string[] }
  | { ok: false; code: SqlGuardErrorCode; message: string };

/**
 * Decide whether `sql` may run. Returns the SQL to execute (with a guaranteed
 * LIMIT) or a structured refusal. Callers must treat `ok: false` as a
 * user-visible failure, never as a silent fallback to raw execution.
 */
export function guardReadQuery(sql: string, options?: { maxLimit?: number }): GuardResult {
  const maxLimit = options?.maxLimit ?? MAX_ROWS;

  if (typeof sql !== 'string' || sql.trim().length === 0) {
    return { ok: false, code: 'empty', message: 'Query is empty.' };
  }
  if (sql.length > SQL_GUARD_MAX_LENGTH) {
    return { ok: false, code: 'too_long', message: 'Query is too long.' };
  }

  // Comments are rejected outright rather than stripped: they are the classic
  // way to hide a second statement from a naive scanner.
  if (/\/\*|\*\//.test(sql) || /--/.test(sql)) {
    return { ok: false, code: 'comment', message: 'Comments are not allowed in AI queries.' };
  }

  const statements = splitStatements(sql).filter((part) => part.trim().length > 0);
  if (statements.length === 0) {
    return { ok: false, code: 'empty', message: 'Query is empty.' };
  }
  if (statements.length > 1) {
    return { ok: false, code: 'multiple_statements', message: 'Only a single statement may run.' };
  }

  const statement = statements[0].trim().replace(/;+\s*$/, '');
  const stripped = stripLiterals(statement);

  if (!/^\s*(select|with)\b/i.test(stripped)) {
    return {
      ok: false,
      code: 'not_read_only',
      message: 'Only SELECT queries are allowed.',
    };
  }

  for (const keyword of FORBIDDEN_KEYWORDS) {
    if (new RegExp(`\\b${keyword}\\b`, 'i').test(stripped)) {
      return {
        ok: false,
        code: 'forbidden_keyword',
        message: `Keyword '${keyword}' is not allowed.`,
      };
    }
  }

  const cteNames = extractCteNames(stripped);
  const tables = extractTableReferences(stripped, cteNames);
  if (tables.length === 0) {
    return { ok: false, code: 'table_not_allowed', message: 'No readable table referenced.' };
  }
  for (const table of tables) {
    if (!ALLOWED.has(table)) {
      return {
        ok: false,
        code: 'table_not_allowed',
        message: `Table '${table}' is not readable by the assistant.`,
      };
    }
  }

  // A user-scoped table must appear with a user predicate somewhere in the
  // statement. This is intentionally a blunt text check: a false accept here
  // is caught by the row-level re-check in `execute.ts`, and a false reject
  // just costs the planner one retry. The physical column is `user_id`; the
  // camelCase spelling is accepted so a drizzle-flavoured query also passes.
  const touchesUserData = tables.some((table) => USER_SCOPED_TABLES.has(table));
  if (touchesUserData && !/\buser_?id\b/i.test(stripped)) {
    return {
      ok: false,
      code: 'unscoped_query',
      message: 'Query must be scoped to the current user.',
    };
  }

  let limit: number;
  let finalSql: string;
  if (hasLimit(statement)) {
    const parsed = readLimitValue(statement);
    if (parsed === null || parsed < 1) {
      return { ok: false, code: 'bad_limit', message: 'Invalid LIMIT.' };
    }
    limit = Math.min(parsed, maxLimit);
    // Re-inject a clamped limit: a model asking for LIMIT 100000 must not get it.
    finalSql = `${stripTrailingLimit(statement)} LIMIT ${limit}`;
  } else {
    limit = Math.min(DEFAULT_LIMIT, maxLimit);
    finalSql = `${stripTrailingLimit(statement)} LIMIT ${limit}`;
  }

  return { ok: true, sql: finalSql, limit, tables };
}
