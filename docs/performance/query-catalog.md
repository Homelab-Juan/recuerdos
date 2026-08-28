# Finance query catalog — perf-00 initial entries

These entries describe the current ownership paths. Exact runtime timings and
freshness samples remain pending because the release instrumentation emitted no
records. Coarse Android evidence is recorded in `perf-00-baseline.md`; it does not
support a causal bottleneck ranking or optimization claim.

## FIN-00 — Finance overview dashboard

| Field | Value |
|---|---|
| Screen / route | OverviewScreen / `/finance` |
| Domain | finance |
| Consumer hook | `useFinanceOverview` in `domains/finance/hooks/useFinanceOverview.ts` |
| Repository / Convex query | `useFinanceDashboardAsOf` → finance dashboard repositories |
| Query key | user identity + finance scope + selected day + dashboard version |
| Inputs | user, scope, selected day/month |
| Output snapshot | summary, accounts, loans, recurring, expense totals; nullable while loading |
| Criticality | critical |
| User-visible deadline | first Finance viewport |
| Freshness policy | repository/local invalidation and screen refresh |
| Source of truth | SQLite |
| Local-first behavior | locally available dashboard renders offline |
| Invalidation scope | finance tables, grants, selected scope |
| Remote invalidation | delta sync/watermark |
| Cancellation | hook lifecycle guard; exact query cancellation pending |
| Deduplication | not cataloged |
| Retention | while focused/current existing behavior |
| Preload | never measured; no change |
| Mounting | on demand |
| Concurrency | serialized SQLite policy |
| Restore/logout behavior | existing restore and full logout DB clear |
| Error contract | existing localized repository error handling |
| Metrics | pending startup, repository, SQLite, render metrics |
| Current evidence | `perf-00-baseline.md`; ownership documented, runtime timing pending |
| Owner / next action | `perf-01-query-runtime-contract-and-finance-inventory` |

## FIN-01 — Transactions screen data

| Field | Value |
|---|---|
| Screen / route | TransactionsScreen / `/finance/transactions` |
| Domain | finance |
| Consumer hook | `useTransactionsScreenData` in `domains/finance/hooks/useTransactionsScreenData.ts` |
| Repository / Convex query | `transactionRepository.list(userId, {}, 1)` + `recurringRepository.listUpcoming(userId)` |
| Query key | `user:${userId}:finance.transactions-screen-data:v1` |
| Inputs | user, current finance scope, first transaction page, upcoming horizon |
| Output snapshot | hasTransactions boolean and upcoming recurring entries |
| Criticality | important |
| User-visible deadline | first viewport |
| Freshness policy | shared snapshot, 1s fresh window, stale-while-refresh |
| Source of truth | SQLite |
| Local-first behavior | first page and recurring entries available offline |
| Invalidation scope | transactions, recurring, grants |
| Remote invalidation | delta sync/watermark |
| Cancellation | logical generation guard; no transport cancellation |
| Deduplication | one in-flight promise per key around the existing `Promise.all` pair |
| Retention | bounded shared runtime (100 entries), user/all clear support |
| Preload | never measured; no change |
| Mounting | on demand |
| Concurrency | bounded coordinated reads under existing policy |
| Restore/logout behavior | existing repository queue and DB clear |
| Error contract | existing screen error fallback |
| Metrics | `finance.transactions-screen-data` opt-in duration; SQL/render pending |
| Current evidence | `perf-00-baseline.md`; runtime contract added, timing pending |
| Owner / next action | FIN-00 and FIN-02 intentionally remain unmigrated |

FIN-00 remains out of scope for this migration. FIN-02 is covered by
`perf-02-budget-runtime-migration.md`.

## FIN-02 — Budget screen data

| Field | Value |
|---|---|
| Screen / route | BudgetScreen / `/finance/budget` |
| Domain | finance |
| Consumer hook | `useBudgetScreenData` in `domains/finance/hooks/useBudgetScreenData.ts` |
| Repository / Convex query | `budgetRepository.getActive` + `categoryRepository.list` + `budgetRuleRepository.listByBudget/listByUser` |
| Query key | `user:${userId}:finance.budget-screen-data:v1` |
| Inputs | user, active budget, category/grant scope |
| Output snapshot | budget rules and categories; empty/loading states |
| Criticality | important |
| User-visible deadline | first viewport/interaction |
| Freshness policy | shared runtime snapshot; refresh key invalidates the keyed entry |
| Source of truth | SQLite |
| Local-first behavior | budgets and categories available offline |
| Invalidation scope | budgets, budget rules, categories, grants |
| Remote invalidation | delta sync/watermark |
| Cancellation | logical generation guard; no transport cancellation |
| Deduplication | one in-flight promise per key across the initial pair and dependent rules |
| Retention | bounded shared runtime (100 entries), user/all clear support |
| Preload | never measured; no change |
| Mounting | on demand |
| Concurrency | initial pair coordinated; rules follow active budget |
| Restore/logout behavior | existing repository queue and DB clear |
| Error contract | existing screen error fallback |
| Metrics | `finance.budget-screen-data` opt-in duration; SQL/render pending |
| Current evidence | `perf-00-baseline.md`; runtime migration preserves the existing read order |
| Owner / next action | follow-up performance measurement |
