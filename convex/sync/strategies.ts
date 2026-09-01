// Data definitions for sync table strategies.
// Extracted from sync/index.ts — pure data, no logic, no Convex imports.

export const TABLE_MAP = {
  finance_transactions: "finance_transactions",
  finance_accounts: "finance_accounts",
  finance_categories: "finance_categories",
  fitness_routines: "fitness_routines",
  fitness_exercises: "fitness_exercises",
  fitness_calendar_assignments: "fitness_calendar_assignments",
  fitness_workout_logs: "fitness_workout_logs",
  fitness_exercise_notes: "fitness_exercise_notes",
  fitness_workouts: "fitness_workouts",
  health_trackers: "health_trackers",
  health_events: "health_events",
  health_tracker_items: "health_tracker_items",
  finance_stores: "finance_stores",
  finance_recurring: "finance_recurring",
  finance_loans: "finance_loans",
  finance_loan_rate_periods: "finance_loan_rate_periods",
  finance_loan_amortization_events: "finance_loan_amortization_events",
  finance_loan_balance_adjustments: "finance_loan_balance_adjustments",
  finance_budgets: "finance_budgets",
  finance_budget_rules: "finance_budget_rules",
  user_preferences: "user_preferences",
  finance_goals: "finance_goals",
  finance_savings: "finance_savings",
  finance_monthly_summaries: "finance_monthly_summaries",
  finance_split_items: "finance_split_items",
  finance_investment_groups: "finance_investment_groups",
  finance_investment_assets: "finance_investment_assets",
  finance_wealth_allocations: "finance_wealth_allocations",
  finance_emergency_funds: "finance_emergency_funds",
  finance_emergency_fund_allocations: "finance_emergency_fund_allocations",
  finance_notifications: "finance_notifications",
  finance_sinking_funds: "finance_sinking_funds",
  finance_sinking_fund_funding: "finance_sinking_fund_funding",
  share_grants: "share_grants",
  sync_deletions: "sync_deletions",
} as const;

export type TableName = keyof typeof TABLE_MAP;

export const TABLES: TableName[] = [
  "finance_transactions",
  "finance_accounts",
  "finance_categories",
  "fitness_routines",
  "fitness_exercises",
  "fitness_calendar_assignments",
  "fitness_workout_logs",
  "fitness_exercise_notes",
  "fitness_workouts",
  "health_trackers",
  "health_events",
  "health_tracker_items",
  "finance_stores",
  "finance_recurring",
  "finance_loans",
  "finance_loan_rate_periods",
  "finance_loan_amortization_events",
  "finance_loan_balance_adjustments",
  "finance_budgets",
  "finance_budget_rules",
  "user_preferences",
  "finance_goals",
  "finance_savings",
  "finance_monthly_summaries",
  "finance_split_items",
  "finance_investment_groups",
  "finance_investment_assets",
  "finance_wealth_allocations",
  "finance_emergency_funds",
  "finance_emergency_fund_allocations",
  "finance_notifications",
  "finance_sinking_funds",
  "finance_sinking_fund_funding",
  "share_grants",
  "sync_deletions",
];

// Tables a client must never push through `applyChanges`.
//
// - `finance_monthly_summaries` is recomputed server-side from transactions
//   (`convex/finance/summaryTrigger.ts`) and locally from SQLite triggers
//   (`lib/repositories/finance/triggers.ts`). The switch below has no write case
//   for it by design (comment: "client must NOT push"). Without this guard a push
//   would fall through the switch and be reported accepted + bump the watermark
//   while persisting nothing.
// - `sync_deletions` is the server-only tombstone protocol table. Rows are
//   written exclusively by `recordDeletion()` server-side; clients only ever PULL
//   them and there is no local Drizzle table for them (`lib/sync/tableMap.ts`
//   omits it). A client push has no valid target.
//
// Rejecting here (before the switch) turns a stray push into a loud rejection
// instead of a silent false "accepted".
export const SERVER_WRITE_ONLY_TABLES = new Set<TableName>([
  "finance_monthly_summaries",
  "sync_deletions",
]);

// Per-table sync strategy. Every read MUST be scoped to the calling user via
// an index (or a parent ownership path) AND limited to rows changed since
// `lastPulledAt` using index pushdown (`.gte(timeField, since)`).
// This replaces the old pattern of full `.collect()` + JS `.filter(isChangedSince)`
// which wasted ~91% I/O on zero-change polls.
//
// Tables with `updatedAt` in the Convex schema use `timeField: "updatedAt"` with
// the dedicated `by_*_updatedAt` composite index. Tables without `updatedAt` use
// `timeField: "_creationTime"` — Convex auto-appends `_creationTime` to every index
// so any user-scoped index supports `.gte("_creationTime", since)`.
export type SyncTableStrategy =
  | { kind: "user"; index: string; field?: string; timeField: "updatedAt" | "_creationTime" | "deletedAt" }
  | { kind: "via_routines"; timeField: "updatedAt" | "_creationTime" }
  | { kind: "via_loans"; childIndex: string; timeField: "updatedAt" | "_creationTime" }
  | { kind: "via_grants" }
  | { kind: "owner_or_grantee"; timeField: "updatedAt" | "_creationTime" };

export const TABLE_SYNC_STRATEGY: Record<TableName, SyncTableStrategy> = {
  // ── Tables with updatedAt → use by_*_updatedAt index ─────────────
  finance_transactions:       { kind: "via_grants" },
  finance_accounts:           { kind: "via_grants" },
  finance_categories:         { kind: "via_grants" },
  finance_stores:             { kind: "via_grants" },
  finance_recurring:          { kind: "via_grants" },
  finance_loans:              { kind: "via_grants" },
  finance_savings:            { kind: "user", index: "by_userId_updatedAt", timeField: "updatedAt" },
  finance_budgets:            { kind: "via_grants" },
  finance_budget_rules:       { kind: "via_grants" },
  user_preferences:           { kind: "user", index: "by_user_updatedAt", field: "userId", timeField: "updatedAt" },
  finance_goals:              { kind: "via_grants" },
  finance_monthly_summaries:  { kind: "user", index: "by_userId_updatedAt", timeField: "updatedAt" },
  fitness_workouts:           { kind: "user", index: "by_user_updatedAt", timeField: "updatedAt" },
  health_events:              { kind: "user", index: "by_user_updatedAt", timeField: "updatedAt" },
  health_tracker_items:       { kind: "user", index: "by_user_updatedAt", timeField: "updatedAt" },

  // ── Tables with updatedAt → use by_*_updatedAt index ─────────────
  fitness_routines:           { kind: "user", index: "by_user_updatedAt", timeField: "updatedAt" },
  fitness_calendar_assignments:{ kind: "user", index: "by_user_updatedAt", timeField: "updatedAt" },
  fitness_workout_logs:       { kind: "user", index: "by_user_updatedAt", timeField: "updatedAt" },
  fitness_exercise_notes:     { kind: "user", index: "by_user_updatedAt", timeField: "updatedAt" },
  health_trackers:            { kind: "user", index: "by_user_updatedAt", timeField: "updatedAt" },
  finance_split_items:        { kind: "via_grants" },
  finance_investment_groups:  { kind: "user", index: "by_userId_updatedAt", timeField: "updatedAt" },
  finance_investment_assets:  { kind: "user", index: "by_userId_updatedAt", timeField: "updatedAt" },
  finance_wealth_allocations: { kind: "user", index: "by_userId_updatedAt", timeField: "updatedAt" },
  finance_emergency_funds:    { kind: "user", index: "by_userId_updatedAt", timeField: "updatedAt" },
  finance_emergency_fund_allocations: { kind: "user", index: "by_userId_updatedAt", timeField: "updatedAt" },
  finance_notifications:      { kind: "user", index: "by_userId_updatedAt", timeField: "updatedAt" },
   finance_sinking_funds:       { kind: "user", index: "by_user_updatedAt", field: "userId", timeField: "updatedAt" },
   finance_sinking_fund_funding: { kind: "user", index: "by_user_updatedAt", field: "userId", timeField: "updatedAt" },
  share_grants:               { kind: "owner_or_grantee", timeField: "updatedAt" },

  // ── Delete tombstones ─────────────────────────────────────────────
  sync_deletions:             { kind: "user", index: "by_user_deletedAt", field: "userId", timeField: "deletedAt" },

  // ── Child tables (owned via parent) ──────────────────────────────
  fitness_exercises:           { kind: "via_routines", timeField: "updatedAt" },
  finance_loan_rate_periods:   { kind: "via_loans", childIndex: "by_loanId_updatedAt", timeField: "updatedAt" },
  finance_loan_amortization_events: { kind: "via_loans", childIndex: "by_loanId_updatedAt", timeField: "updatedAt" },
  finance_loan_balance_adjustments: { kind: "via_loans", childIndex: "by_loanId_updatedAt", timeField: "updatedAt" },
};
