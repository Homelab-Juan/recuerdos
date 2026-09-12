# Task 01 — NativeWind preview bump to v5 latest (isolated, no UI changes)

## Scope

- Decide the pin target with this rule, evaluated fresh at execution time (any
  version named below goes stale — re-check, do not trust it):
  1. Check nativewind's actual current state: `npm view nativewind dist-tags`
     and `npm view react-native-css dist-tags`, plus the `nativewind/nativewind`
     GitHub discussion tracking the 5.0 release checklist (discussion #1818,
     "Nativewind 5.0 → latest: release plan & checklist" — search
     "Nativewind 5.0 release plan checklist" if it has moved).
  2. If a 5.0 RC (or later) has shipped: pin to it directly. Per the maintainers
     (that discussion), once an RC cuts no more API-breaking changes land before
     final — only bug fixes — so it is a safe foundation for tasks 02–06's
     migration work, no v4 detour needed.
  3. If no RC has shipped yet: pin to the current v4.x stable line now, so tasks
     02–06 aren't blocked waiting on an upstream release. The `README.md`
     deferred-v5 note covers the follow-up — do not create a v5 migration task
     file speculatively; there is nothing to spec until v5 exists.
- Record whichever path was taken, and why, in the "Evaluation record" section
  below so the next person/agent doesn't have to re-derive it.
- Pin `package.json` (`nativewind`, `react-native-css` / interop companion) to the
  rule's outcome.
- Follow the official v4→v5 migration guide only if landing on v5; if landing on v4
  (downgrade from preview), remove preview-only APIs from the ~29 current `className`
  call sites and the `ThemeProvider` CSS-var bridge
  (`shared/ui/theme/ThemeProvider.tsx:85-116`).
- No visual changes: zero `className`↔`StyleSheet` conversions, zero token changes, zero new
  components. Any file touched must render byte-identical UI in both themes.

## Evaluation record

- **2026-09-11 (cleanup pass, re-check at execution):** no RC — `nativewind`
  dist-tags are `latest: 4.2.6`, `preview: 5.0.0-preview.4` (full version list tops
  out at `5.0.0-preview.4`, no `rc`/`5.0.0` entry); `react-native-css` dist-tag is
  `latest: 3.0.7` (repo is on `3.0.4` per the ADR); discussion #1818 still lists
  "Cut an RC" as an incomplete, blocked item. So the rule resolves to branch 3
  today: pin `nativewind` to the v4.x stable line (**4.2.6** observed) with its
  `react-native-css` companion (**3.0.7** observed), exact versions to be confirmed
  by the executor's fresh check.
- **2026-09-12 (OVERRIDE by Juan — supersedes the 2026-09-11 rule outcome, do not
  re-derive):** fresh `npm view` check confirms the release line is unchanged —
  `nativewind` dist-tags `latest: 4.2.6`, `preview: 5.0.0-preview.4`, no RC;
  `react-native-css` dist-tag `latest: 3.0.7`; discussion #1818 still shows no RC
  cut. The rule's default outcome would still be branch 3 (v4 stable), but Juan
  explicitly chose to go straight to **NativeWind v5 at the verified-latest
  pre-release (`5.0.0-preview.4`)** now, accepting the risk of building on a
  pre-RC API. Reasoning: avoiding a second migration pass (preview→v4→v5)
  outweighs the pre-RC API risk for this project — tasks 02–06 build directly on
  the v5 line, no v4 detour. Target at execution: `nativewind@5.0.0-preview.4`
  with `react-native-css@3.0.7` (satisfies the preview.4 `^3.0.1` peer range);
  re-check dist-tags immediately before installing and take whatever is newest
  if a newer preview or RC has shipped since — do not blindly install preview.4.
  Nothing is deferred: there is no follow-up "migrate to v5" task.

## v5 migration-guide applicability (preview.2 → preview.4 delta)

- This is a **preview-to-preview bump on the v5 line, not a v4→v5 migration**,
  so the v4→v5 migration guide's 7 setup steps do **not** apply — all already
  satisfied on this repo: `global.css` already uses the v5 Tailwind v4 imports
  (`tailwindcss/theme.css`, `preflight.css`, `utilities.css`, `nativewind/theme`);
  `metro.config.js` already calls `withNativewind(config)` with no second arg;
  `postcss.config.mjs` already has `@tailwindcss/postcss`; no `tailwind.config.js`;
  no `nativewind/babel` entry; `package.json` already carries the
  `lightningcss: 1.30.1` override. Verified by inspection 2026-09-12.
- Preview.3/Preview.4 release notes are chore-only (release-it config restore,
  `./types` export fix, SafeAreaView cssInterop deprecation removal) — no
  API-breaking changes in this delta. No code changes required beyond the version
  bump.
- Deliberately **not** migrated in this task: the `vars()` → `VariableContextProvider`
  deprecation (`shared/ui/theme/ThemeProvider.tsx:5,85-116`). `vars()` still
  functions in preview.4; swapping the theme bridge would touch rendering output
  and break this task's byte-identical-UI / version-only-diff guarantee. Flagged
  for the domain migration tasks (02–05) if the deprecation starts warning.

## Execution record (2026-09-12, branch `ui-unification/task-01-nativewind-v5`)

- Fresh dist-tag check immediately before install: `nativewind` → `latest: 4.2.6`,
  `preview: 5.0.0-preview.4`, no RC; `react-native-css` → `latest: 3.0.7`. Landed:
  `nativewind@5.0.0-preview.4` + `react-native-css@3.0.7`
  (`package.json` floors `^5.0.0-preview.4` / `^3.0.7`; `npm ls` resolves flat,
  preview.4's `^3.0.1` peer satisfied). Diff is version-only: 2 lines each in
  `package.json` / `package-lock.json`; no source, bridge, or style files touched.
- Gate: `tsc --noEmit` 0 errors; `npm run lint` 0 errors (+2 pre-existing
  `import/no-duplicates` warnings in `app/_layout.tsx`, domain boundaries clean);
  vitest **16 failed / 1802 passed (1818)** — the 16 failures are exactly the
  `critical-bugfixes-status.md` baseline set, no new failures.
- Axe (wcag2a+wcag2aa) **zero violations on all 7 guarded routes**: `/`, `/finance`,
  `/workouts`, `/health`, `/settings/user`, `/finance/budget`, `/finance/recurrentes`.
- Note: the default `npm run test:e2e` setup project could not validate the saved
  CLI session (expired OAuth; its skip-check races the client's auth redirect and
  it runs without `storageState`), so the axe run used an equivalent temporary
  config with the suite's `storageState` refreshed from a live authenticated
  session. Temp spec/config removed afterwards; `playwright/.auth/user.json`
  (gitignored) now holds the refreshed session.

## Acceptance criteria

- `npm ls nativewind react-native-css` resolves to the override target —
  `nativewind@5.0.0-preview.4` (or newer if dist-tags moved at execution time)
  with `react-native-css@3.0.7+` — compatible with Expo 57 / RN 0.86 / React 19.2.
- Full test suite passes with no new failures vs `docs/tasks/critical-bugfixes-status.md`.
- Axe check on all 7 guarded routes (`/`, `/finance`, `/workouts`, `/health`,
  `/settings/user`, `/finance/budget`, `/finance/recurrentes`) shows zero violations
  (unchanged from baseline). Tightened from the original 3-route spot check because
  task 01 knowingly lands on a pre-release foundation.
- `git diff` contains only version/bridge-plumbing changes; reviewer can verify no style values
  changed.

## Must not contradict

- `docs/decisions/0004-ui-unification.md` (Action item: check-then-pin — this task's
  rule is that check, made explicit).
- `docs/architecture/UI_FRAMEWORK_OPTIONS.md` §1 (Expo 57 / RN 0.86 compat row) and §2 NativeWind
  notes (v5 preview + pinned `lightningcss` supply-chain watch).
- `AGENTS.md` rules 1–3 (executed tests, regression gate, branch discipline).

## Done means

Done means the v5-preview styling engine is pinned (per the 2026-09-12 override) with a green gate, so task **02** (and 06, which
only needs 01) can start `className` work directly on the v5 line — no v4 detour, no second migration.
