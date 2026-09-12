# Task 01 — NativeWind preview → stable migration (isolated, no UI changes)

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

## Acceptance criteria

- `npm ls nativewind react-native-css` (or interop equivalent) resolves to the
  rule's outcome — the v4 stable line, or v5 at RC-or-later — compatible with
  Expo 57 / RN 0.86 / React 19.2.
- Full test suite passes with no new failures vs `docs/tasks/critical-bugfixes-status.md`.
- Axe spot check on `/`, `/finance`, `/workouts` shows zero violations (unchanged from baseline).
- `git diff` contains only version/bridge-plumbing changes; reviewer can verify no style values
  changed.

## Must not contradict

- `docs/decisions/0004-ui-unification.md` (Action item: check-then-pin — this task's
  rule is that check, made explicit).
- `docs/architecture/UI_FRAMEWORK_OPTIONS.md` §1 (Expo 57 / RN 0.86 compat row) and §2 NativeWind
  notes (v5 preview + pinned `lightningcss` supply-chain watch).
- `AGENTS.md` rules 1–3 (executed tests, regression gate, branch discipline).

## Done means

Done means the stable styling engine is pinned with a green gate, so task **02** (and 06, which
only needs 01) can start `className` work without building on a preview foundation.
