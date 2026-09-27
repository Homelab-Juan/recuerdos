# STATE — AI chat v2 (`feat/ai-chat-v2`)

Goal: an AI-centric app where you ask a question in plain language and get a
generated, beautiful view of your real data — local-first, local AI, no cloud
required. "Make it the best app possible with the data I have."

## Done

- **Branch** `feat/ai-chat-v2` off `master` @ `ef26186a`.
- **Baseline captured** before any change: `npm test` = **9 failed / 1982 passed
  (1991), 6 files**. These are the pre-existing failures; any NEW failure stops
  the work. Failing files: `convex/tests/transactionTime.test.ts`,
  `domains/finance/hooks/transactionInvalidationScopes.test.ts` (2),
  `domains/workouts/components/DayStripDatePicker.test.ts`,
  `lib/db/schema/syncLogs.schema.test.ts` (2),
  `lib/sync/syncIdMap.test.ts`, `shared/ui/components/Skeleton.test.tsx` (2).
- **ADR 0005** written: `docs/decisions/0005-ai-chat-view-generation.md`.
  Decision: the model emits a **declarative ViewSpec**, never code; a
  hand-written registry renders it. Chosen over model-generated JSX because a
  3B on-device model cannot be trusted with the render path, and because it
  makes generated views inherit the WCAG AA floor.
- **`lib/ai/v2/viewSpec.ts`** — zod ViewSpec DSL. Blocks: `kpi`, `statGroup`,
  `bar`/`line`/`donut`, `table`, `list`, `timeline`, `text`, `insight`.
  `parseViewSpec` returns issues instead of throwing (drives model retry).
- **`lib/ai/v2/sql/guard.ts`** — read-only SQL guard. Single statement,
  SELECT/WITH only, table allowlist (27 tables), forced+clamped LIMIT, comment
  rejection, user-scope requirement, forbidden-keyword scan over
  literal-stripped SQL. **30/30 tests green.**
- **`lib/ai/v2/sql/execute.ts`** — execution with row-level user filtering
  (second line of defence), 4s wall clock, row cap.
- **`lib/ai/v2/planner/timeWindow.ts`** — "this week" / "last month" / "last 30
  days" → concrete date ranges, clock-injected and pure.
- **`lib/ai/v2/planner/deterministic.ts`** — 14 intents (spend total/by
  category/trend, biggest expenses, income vs expense, steps, weight, workouts,
  duration, recurring, budget, accounts, health, table preview). No model
  needed. **66/66 tests green** including "every planned SQL passes the guard".
- **`lib/ai/v2/blocks/registry.tsx`** — SVG bar/line/donut charts, tables with
  real `role="table"/"row"/"columnheader"/"cell"`, lists, timeline, insights.
  Charts carry `accessibilityLabel` prose summaries.
- **`lib/ai/v2/providers/index.ts`** — provider seam. `llama.rn` on native,
  a `registerWebProvider` slot for WASM on web, `rulesOnlyProvider` default.
- **`lib/ai/drivers/LlamaRnDriver.ts`** — **`chat()` implemented** (was
  `NotImplementedError`): async-iterable token streaming, abort, callback
  restore. This is the real on-device chat path.
- **`domains/ai/`** — `useAssistant` (reducer + ask/refine/reset),
  `AssistantScreen`, and `refineSpecLocally` ("make it a bar chart", "taller",
  "remove a block") as a pure spec→spec op needing no model.
- **`app/ai.tsx` route** + registered in `AppShell` + header entry (reachable,
  not orphaned). i18n added to `es.ts` and `en.ts`.

## Bugs found and fixed while building

1. Guard treated CTE names as tables → every CTE query refused. Fixed with
   paren-depth-0 CTE-name extraction.
2. Guard read `LIMIT` from the literal-stripped string, so all limits parsed as
   0. Fixed to read the original statement.
3. `viewSpec.ts` used `MAX_POINTS` before its declaration (temporal dead zone).
4. `\b(categor)\b` never matched "category" — the trailing `\b` sits between
   `r` and `y`. Broke intent routing for the most common finance question.
5. `Body` used in the renderer but not imported (resolved to the DOM type).

## In progress

- Dev server for web verification: `npx expo start --web --port 8081`,
  log at `/tmp/opencode/expo-web.log`.

## Next, in order

1. **Verify `/ai` renders** via Playwright before building further on it.
2. **External model providers** — generalise the existing `GeminiApiDriver`
   into an OpenAI-compatible + Gemini endpoint provider so cloud models work as
   a first-class option alongside local.
3. **Web local AI** — wllama WASM wired into the `registerWebProvider` slot.
4. **Synthetic data generator** — the dev dataset is 20 transactions / 1 user,
   so generated views have nothing to show. This is the highest-leverage item
   for "best app possible with the data I have".
5. **UI polish** pass driven by real Playwright screenshots.
6. **Verification gate**: full suite vs baseline, `scripts/axe-check.mjs`
   including `/ai`, `npm run test:e2e`.
7. **Dependency upgrades** (user-requested, do last so they cannot mask feature
   bugs): Expo SDK 58 beta, `llama.rn` 0.13.0-rc.6.

## Blocked / open

- Web local inference needs a several-GB model download; not verifiable in
  this session. Kept as a registration slot rather than a hard import so
  nothing ships a broken promise.
- `.expo/types/router.d.ts` only regenerates when the dev server starts, so
  `tsc` cannot see a brand-new route until then.

## Single next action

Start the web dev server, confirm `/ai` loads, and drive it with Playwright.
