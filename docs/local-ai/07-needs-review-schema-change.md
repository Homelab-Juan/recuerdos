# 07 — (SUPERSEDED in v3) Schema Change: `needsReview` Column

> **⚠️ This subtask is OBSOLETE as of v3 (2026-07-27). Kept as a tombstone so
> the file number doesn't break links; do not implement it.**
>
> **Why it's gone:** v3 architectural decision #3 removed the `needsReview`
> flag entirely. The Add Transaction modal **is** the human review step — the
> canonical flow pre-populates the modal, the user edits if needed, and they
> tap Save. A second, persisted review flag is redundant. v3's deterministic
> validation idea (v2 finding #5) was also dropped because the modal + the
> existing form's amount/time validation already cover it.
>
> **Consequence:** v3 makes **zero schema changes** — no new Drizzle column,
> no Convex schema change, no `migrate.ts` ALTER, no `npx convex codegen`
> required by this plan. `receiptPath` (the only persistence touchpoint) is
> already an existing column.
>
> **Where to look instead:** the v3 canonical pipeline is documented in
> [`01-overview.md`](./01-overview.md). The v3 UI flow (no `needsReview`) is in
> [`09-ui-wiring.md`](./09-ui-wiring.md). The v3 subtask index is in
> `01-overview.md`.
>
> This file intentionally retains no implementation content. If you arrived
> here via an old link, go to `01-overview.md` for the current plan.
