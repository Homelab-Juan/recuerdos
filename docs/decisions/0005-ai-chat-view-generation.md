# ADR 0005 — AI chat as a primary interface: generated view specs over local SQLite

- **Status:** accepted (2026-09-28) — branch `feat/ai-chat-v2`, documents + implementation.
- **Related:** `docs/architecture/DATA_INVENTORY.md` (33 tables, real field shapes),
  `docs/architecture/sync.md` (SQLite is the local source of truth),
  `docs/decisions/0004-ui-unification.md` (NativeWind + in-house kit stays),
  `lib/ai/` (existing model driver seam), `docs/tasks/ai-chat-v2/STATE.md`.
- **Supersedes nothing.** V1 routes remain; this adds an AI-driven surface alongside them.

## Context

The app is a local-first personal tracker: finance, fitness, health, hogar, social,
over 33 SQLite tables mirrored to Convex. Today every insight is a hand-built screen
(`app/finance/*`, `app/workouts/*`, …) — ~138 features, each one a bespoke route,
each one written by hand. The cost is linear: a new view is a new file, a new nav
entry, new a11y audit, new tests.

Two observations make a generative surface worth building here:

1. **The data is already queryable in one place.** `getRawDb()`
   (`lib/db/driver.ts:19`) returns the raw SQLite handle on both web (OPFS via
   `wa-sqlite`) and native (`expo-sqlite`). Every read the app does already goes
   through SQL. So "ask a question, get a view" needs no new storage, no new sync,
   and no server round-trip — the query is local, private, and offline-capable.
2. **The model driver seam already exists but is unidirectional.**
   `lib/ai/types.ts:59` declares `chat()`, and all four drivers
   (`LlamaRnDriver`, `GeminiApiDriver`, `GeminiNanoDriver`,
   `AppleFoundationDriver`) throw `NotImplementedError` from it. The seam was
   built for receipt extraction (`extractStructured`) and never grew a converse.
   `llama.rn` is already a dependency and a driver already works on native.

## Decision

**A chat-first surface where the model emits a declarative view spec, never code.**

1. **The unit of generation is a `ViewSpec`** — a zod-validated JSON document
   describing a tree of presentation blocks (`kpi`, `bar`, `line`, `table`,
   `list`, `timeline`, `text`, `insight`). It is data, not source. It is
   persisted, re-runnable, diffable, and refinable.
2. **The renderer is a fixed, hand-written registry** keyed by block type. Every
   block is a real React Native component using the existing `useTheme()` tokens
   and `shared/ui` kit. The model cannot emit JSX, imports, or styles — so it
   cannot produce an inaccessible or unstyled view, and a bad generation is a
   validation error, not a broken screen.
3. **Data access goes through a guarded SQL layer** (`lib/ai/v2/sql/`): read-only
   (`SELECT`/`WITH`/`PRAGMA`-free), allowlisted tables, forced `LIMIT`,
   statement timeout, and mandatory `userId` scoping. Repositories stay the
   write path; the SQL layer is read-only and never imports `convex/`.
4. **A deterministic planner runs before the model.** Intent patterns map to
   query + spec without inference. This is the reliability floor: the common
   questions ("how much did I spend this week") must never depend on a local
   model being downloaded, warm, or correct. The model handles what rules can't:
   novel phrasings, follow-ups, and refinements.
5. **Inference is a swappable provider**, because the platforms differ
   materially: `llama.rn` on native (already a working driver, pinned to
   `0.13.0-rc.6`), a WASM slot on web, any OpenAI-compatible or Gemini
   endpoint for cloud, and a deterministic provider for tests and for when no
   model is installed. The UI never branches on which is active, and the
   engine that actually answered is always shown.
6. **A11y floor is unchanged and non-negotiable.** Blocks render inside the
   existing shell; `/ai` joins the axe-check route list. Generated views are
   held to the same WCAG 2.1 AA bar as hand-built ones — which the
   registry-renderer decision is what makes achievable.

## Alternatives considered

1. **Let the model generate React/JSX and eval it.** Rejected: unreviewable code
   reaching the render path, no a11y guarantee, breaks under refactors, and a
   3B-class on-device model cannot be trusted to emit correct JSX
   consistently. `ViewSpec` + registry gets most of the expressiveness with
   none of the blast radius.
2. **Fine-tune a small model to emit the block DSL.** Not rejected, deferred.
   The DSL is deliberately a stable, narrow target so this *can* be a later
   fine-tune, but it is not a prerequisite: the deterministic planner plus a
   general instruct model covers the first useful version.
3. **Route all analysis through Convex** (dispatch a Qwen-scale job server-side,
   return blocks). Rejected as the *only* path: it makes every read network-bound
   and breaks the local-first guarantee. It stays a legitimate later
   optimization for expensive cross-device analysis, behind the same `ViewSpec`
   contract — which is the point of making the contract the boundary.
4. **Chat as a replacement for all existing routes.** Rejected. Local-first means
   the app must work with no model installed; chat is an accelerator over the
   data, not the only door to it.

## Consequences

- New "views" cost a block spec, not a route. The 33-table inventory becomes
  reachable without writing 33 screens.
- The SQL layer is a new read path and therefore a new place to get privacy
  wrong. It is allowlisted, read-only, user-scoped, and separately tested.
- A local model is optional. The app is fully usable — and fully testable —
  without one, which is what makes the a11y and Playwright gates meaningful.
- Generated views are first-class persisted objects, so refinement is a
  data operation (`tweak` → new spec) rather than a re-prompt from scratch.

## Addendum (2026-09-28) — SDK 58 held, llama.rn taken

Expo SDK 58 was trialled on this branch and **reverted**; `llama.rn` was
**kept** at `0.13.0-rc.6`. Recorded here because the reasoning is a decision,
not an oversight.

Taking SDK 58 (which pulls `react-native` 0.88.0-rc.1) costs three things
this codebase is not currently able to pay:

1. **149 `tsc` errors across 40 files** from RN 0.88's stricter API. 134 are
   `ViewStyle` narrowing (`position` no longer takes `fixed`/`sticky`), which
   is a genuine type-contract conflict between RN and the
   `react-native-css`/NativeWind styling layer — a decision about the styling
   layer, not a mechanical sweep. The documented `react-native-legacy-deep-imports`
   opt-out does not cover it; none of these are deep imports.
2. **`InteractionManager` is a runtime removal, not just a type.** It is a
   throwing getter under `__DEV__` in 0.88, and `domains/finance/FinanceShell.tsx`
   calls it in two `useEffect`s on every finance mount. Web survives only
   because `react-native-web` supplies its own; native `/finance` would
   crash. Replacing it is blocked by
   `domains/finance/FinanceShell.test.ts:19`, which deliberately pins the
   "prewarm routes after interactions" contract — so the fix requires an
   explicit decision, not an edit.
3. **The install is not reproducible.** No stable `react-native-reanimated`
   declares support for the `0.88.0-rc.1` prerelease, so every fresh
   `npm ci` needs `--legacy-peer-deps` until RN 0.88 ships stable.

`llama.rn` 0.13.0-rc.6 was a free upgrade: `app.plugin.js` is byte-identical
to 0.12.7 and the only breaking change is a TTS signature the repo does not
use. `initLlama`, `completion`, `stopCompletion`, `detokenize` and
`initMultimodal` are unchanged, so the assistant's `chat()` needed no edit.
Pinned exactly rather than with `^`, because a caret on a release candidate
silently admits 0.13.0 final.

Revisit when RN 0.88 is stable and reanimated widens its peer range. The
Strict-TS migration should then be its own initiative with its own decision
record, per the repo's rule about architecture changes.
