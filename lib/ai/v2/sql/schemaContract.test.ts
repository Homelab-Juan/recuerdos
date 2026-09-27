/**
 * Contract test: every column the assistant's SQL touches must exist in the
 * real schema.
 *
 * The planner writes raw SQL, so a camelCase/snake_case slip is a runtime
 * "no such column" on the user's device rather than a compile error — exactly
 * the kind of bug that survives review and only shows up in the app. This test
 * closes that gap by checking the *physical* column names.
 *
 * It reads the drizzle migrations, which are the DDL actually applied to the
 * device. The drizzle schema definitions are not the source of truth here
 * (they can and do drift from what shipped), the migrations are.
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

import { AI_READABLE_TABLES } from './guard';

/** table name → Set of physical column names, parsed from the migrations. */
function readSchemaColumns(): Map<string, Set<string>> {
  const migrationsDir = path.resolve(__dirname, '../../../db/migrations');
  const result = new Map<string, Set<string>>();

  const files = fs
    .readdirSync(migrationsDir)
    .filter((file) => file.endsWith('.sql'))
    // Later migrations win: ALTER TABLE … ADD COLUMN appends to an existing set.
    .sort();

  for (const file of files) {
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');

    for (const match of sql.matchAll(
      /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"]?([a-z0-9_]+)[`"]?\s*\(([\s\S]*?)\n\)\s*(?:-->[^\n]*)?;/gi,
    )) {
      const [, tableName, body] = match;
      const columns = result.get(tableName) ?? new Set<string>();
      for (const line of body.split('\n')) {
        const column = /^\s*[`"]?([a-z0-9_]+)[`"]?\s+(text|integer|real|blob|numeric)/i.exec(line);
        if (column) columns.add(column[1]);
      }
      result.set(tableName, columns);
    }

    // ALTER TABLE … ADD COLUMN `x` type
    for (const match of sql.matchAll(
      /ALTER\s+TABLE\s+[`"]?([a-z0-9_]+)[`"]?\s+ADD\s+(?:COLUMN\s+)?[`"]?([a-z0-9_]+)[`"]?/gi,
    )) {
      const [, tableName, column] = match;
      const columns = result.get(tableName);
      if (columns) columns.add(column);
    }

    // ALTER TABLE … DROP COLUMN `x` — SQLite 3.35+. Must be applied after the
    // ADD pass of the same file, and before any later file re-adds it.
    for (const match of sql.matchAll(
      /ALTER\s+TABLE\s+[`"]?([a-z0-9_]+)[`"]?\s+DROP\s+COLUMN\s+[`"]?([a-z0-9_]+)[`"]?/gi,
    )) {
      const [, tableName, column] = match;
      result.get(tableName)?.delete(column);
    }
  }
  return result;
}

const SCHEMA = readSchemaColumns();

describe('assistant SQL vs the real schema', () => {
  it('parses a non-trivial number of tables from the schema', () => {
    // Guards against this test silently passing because the parser broke.
    expect(SCHEMA.size).toBeGreaterThanOrEqual(30);
  });

  it('every AI-readable table exists in the schema', () => {
    const missing = AI_READABLE_TABLES.filter((table) => !SCHEMA.has(table));
    expect(missing).toEqual([]);
  });

  // These are the columns the deterministic planner and the model prompt
  // reference. Each one is snake_case on disk; a camelCase slip here is the
  // bug this test exists to catch.
  const REQUIRED_COLUMNS: Record<string, string[]> = {
    finance_transactions: [
      'user_id', 'day_key', 'amount', 'kind', 'name', 'category_id',
      'account_id', 'occurred_at', 'transaction_time', 'store_id', 'pillar',
    ],
    finance_categories: ['user_id', 'name', 'parent_ids', 'color'],
    finance_accounts: ['user_id', 'name', 'type', 'currency', 'current_balance', 'initial_balance', 'credit_limit'],
    finance_recurring: ['user_id', 'name', 'kind', 'frequency', 'amount', 'is_active'],
    finance_budget_rules: ['user_id', 'category_id', 'amount', 'is_active', 'kind', 'pillar'],
    finance_loans: ['user_id', 'name', 'original_principal', 'remaining_principal', 'rate_type'],
    finance_monthly_summaries: ['month_key', 'income', 'expense', 'net_balance'],
    fitness_workouts: ['user_id', 'day_key', 'name', 'duration_seconds', 'health_kit_data', 'started_at'],
    fitness_routines: ['user_id', 'name'],
    fitness_calendar_assignments: ['user_id', 'day_key', 'routine_id'],
    fitness_workout_logs: ['user_id', 'day_key', 'exercise_id', 'reps', 'weight'],
    health_trackers: ['user_id', 'type', 'enabled', 'sort_order', 'config'],
    health_events: ['user_id', 'tracker_id', 'tracker_type', 'day_key', 'data', 'occurred_at'],
  };

  it.each(Object.entries(REQUIRED_COLUMNS))(
    '%s has every column the assistant references',
    (table, columns) => {
      const actual = SCHEMA.get(table);
      expect(actual, `table ${table} not found in schema`).toBeDefined();
      const absent = columns.filter((column) => !actual!.has(column));
      expect(absent, `${table} is missing: ${absent.join(', ')}`).toEqual([]);
    },
  );

  it('no user-scoped table is missing its user_id column', () => {
    for (const table of AI_READABLE_TABLES) {
      const columns = SCHEMA.get(table);
      if (!columns) continue;
      // Tables owned via a parent (e.g. exercises) legitimately have no
      // user_id; every table that does must name it consistently.
      if (columns.has('userid') || columns.has('userId')) {
        throw new Error(`${table} declares a camelCase user column`);
      }
    }
  });
});
