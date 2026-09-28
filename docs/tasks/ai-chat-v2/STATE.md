# STATE — AI chat v2 (`feat/ai-chat-v2`)

Goal: an AI-centric app where you ask a question in plain language and get a
generated, beautiful view of your real data — local-first, local AI, no cloud
required. "Make it the best app possible with the data I have."

Last commit: `062350a0`. Branch 12 commits ahead of `master` `@ ef26186a`.

## What exists

- **`lib/ai/v2/viewSpec.ts`** — the zod block DSL (kpi, statGroup, bar/line/
  donut, table, list, timeline, text, insight). The model emits data; a fixed
  registry renders it. See `docs/decisions/0005-ai-chat-view-generation.md`.
- **`lib/ai/v2/sql/`** — read-only guard (allowlist, forced+clamped LIMIT,
  user-scope requirement, forbidden-keyword scan) and an executor with
  row-level user filtering and a 4s wall clock. `schemaContract.test.ts`
  parses the migrations as DDL ground truth.
- **`lib/ai/v2/planner/`** — 26 intents (14 base + 12 extra) that need no
  model, plus `timeWindow` ("this week"/"last month"/"last 30 days" → ranges).
  Every intent's SQL is asserted to pass the guard.
- **`lib/ai/v2/conversation/`** — coaching layer: intent detection, a data +
  note user profile (6 guarded queries), profile-grounded replies, kv-backed
  notes, and follow-up resolution that rewrites the previous turn's SQL when
  that is expressible.
- **`lib/ai/v2/providers/`** — `llama.rn` native, a WASM slot for web, an
  OpenAI-compatible + Gemini cloud provider, an endpoint store, and a
  deterministic rules provider. The engine that answered is always shown.
- **`domains/ai/`** — chat screen, engine badge, streaming reveal, follow-up
  chips, refine, copy, SQL disclosure, settings screen, and the receipt
  capture flow.
- **`domains/diary/`** — a journal synthesised from the user's data (3 guarded
  queries + notes), with planning: 7 pattern detectors over the entry history,
  each with a declared minimum observation count and evidence.
- **`domains/home/`** — rebuilt: today briefing (1 headline, 1 steps gauge,
  ≤4 urgency rows), a working inline ask bar, 3 domain tiles.
- **Design system** — refreshed tokens + palettes ("Northlight"), a real
  elevation ramp, system-scheme following, and a 297-ratio contrast test.
- **`scripts/generate-realistic-data.ts`** — deterministic, idempotent 120-day
  dataset via the repositories, wired to `?seed=realistic` / `?seed=clear`.
- **`tests/ai-chat.spec.ts` + `tests/ai-diary.spec.ts`** — 19 e2e specs.

## Verification (all green at `062350a0`)

- `npx tsc --noEmit` clean. `npm run lint` 0 errors (2 pre-existing warnings).
- `npx vitest run` — **10 failed / 3291 passed, 7 files**, byte-identical to
  the pre-work baseline.
- `npm run test:e2e` — **19/19**.
- `node scripts/axe-check.mjs` — **PASS on all 10 gated routes**, verified
  twice in a row (`/`, `/ai`, `/diary`, `/finance`, `/workouts`, `/health`,
  `/settings/user`, `/settings/ai`, `/finance/budget`, `/finance/recurrentes`).

## Real bugs found and fixed along the way

1. Planner wrote camelCase columns against snake_case tables; and
   `finance_accounts` has no `is_active`/`is_deleted` (dropped in migration
   6). Caught by running the generated SQL against a real DB.
2. `stepTrend`/`weightTrend` read `json_extract(data,'$.value')` while
   `health_events.data` is a typed union — every step and weight view silently
   returned zero. Now a COALESCE over the keys the app writes.
3. `budgetUsage` used `r.userId`/`c.userId` against snake_case columns and
   joined categories on the integer rowid. Both fixed.
4. `getRawDb()` bypassed migrations, so asking in the first ~10s of a cold
   load surfaced SQLite's own "no such table". Both drivers now share one gate.
5. Asking before auth resolved permanently disabled the composer (busy never
   cleared). Fixed.
6. The diary could freeze on empty days — `includeExisting` existed but no
   caller passed it. Fixed.
7. Donut charts logged a React DOM error every render (`origin` is not an SVG
   prop). Fixed.
8. `ExpoImageProcessor` and `GeminiApiDriver` both used native-only file APIs,
   so receipt capture could not work on web at all. Fixed.
9. A migration-gate race I introduced (`if (migrated || !promise)` skipped
   awaiting an in-flight promise) broke every cold start. Fixed.
10. Two suggestion chips advertised intents they did not route to, and two
    Spanish phrases did not detect. All fixed.

## Deliberately not done

- **Expo SDK 58 / RN 0.88** — trialled and reverted; `llama.rn` 0.13.0-rc.6
  kept. Reasoning in the ADR addendum: 149 tsc errors, an `InteractionManager`
  runtime removal that would crash native `/finance`, and an install needing
  `--legacy-peer-deps`.
- **Web local inference (wllama)** — needs a multi-GB download; kept as a
  registration slot rather than a hard import so nothing ships a broken promise.
- **The SDK-58 Strict-TS migration** — should be its own initiative with its
  own decision record.
- **`Skeleton.tsx`** is a stub returning `null` and its test asserts on source
  strings it no longer contains. Pre-existing, unrelated to theming.
- **A cold-start race in `usePaginatedTransactions`** ("no such table:
  share_grants" / "database table is locked", ~1 run in 2). Pre-existing,
  verified on a clean tree. Properly gating the first query on
  `waitForLocalData` is a separate piece of work.

## Single next action

Decide whether to schedule the SDK 58 / RN 0.88 Strict-TS migration (and the
`InteractionManager` replacement) as its own initiative now, or to wait for RN
0.88 stable so the install is reproducible.
