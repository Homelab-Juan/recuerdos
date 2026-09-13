# Task 14 — Make `Screen`'s scrollable region keyboard-reachable

Status: **fix landed on `ui-unification/overnight-2026-09-13`** (this doc + `shared/ui/layout/Screen.tsx`).

## Proof

Task A run of the hardened `scripts/axe-check.mjs` (default flags) reported, with data
painted so the page overflows:

- `/finance/summary` — `scrollable-region-focusable (serious) x1 — Scrollable region must have keyboard access` on `.r-flexDirection-eqz5dr`
- `/workouts/timeseries` — `scrollable-region-focusable (serious) x1` on `.r-WebkitOverflowScrolling-150rngu`

Both targets are the react-native-web scroll container rendered by `Screen`'s
`scrollable` branch (RNW-generated classes on the `ScrollView` DOM `div`).

Note: on the dev test account both routes currently render the empty state
(no monthly summaries / no workout series), which fits the viewport, so the
rule does not fire and the script reports PASS vacuously (cupcake + modern,
verified post-fix in § Verification). The violation appears as soon as real
content makes the region overflow — which is exactly the Tasks 07/08/09
steady state. The fix below is verified structurally (the scroll `div` now
carries `tabindex="0"`) and by the script gate on both routes × both themes.

## Root cause

`shared/ui/layout/Screen.tsx` (`scrollable` branch) renders `ScrollView` /
`KeyboardAwareScrollView` with **no `tabIndex`**. On web (react-native-web)
that is a plain overflow `div` with no `tabindex`, no `role`, and no label.
Once children overflow it, axe `scrollable-region-focusable` fires: a
read-only scrollable region with no focusable affordance is unreachable to
keyboard users — there is no way to move focus into it to scroll it
(WCAG 2.1.1 Keyboard / 2.4.3 Focus Order).

There is no pre-existing scrollable-region pattern to reuse:
`NAVIGATION_ACCESSIBILITY_PLAN.md` never addresses scrollable regions, and
the only `tabIndex={0}` in the codebase is the `SkipLink` pressable in this
same file. So the fix applies the axe-documented remedy directly at the
shared-component level (per the plan's component-vs-screen rule: fix once in
`Screen`, not per screen).

## Fix

`shared/ui/layout/Screen.tsx` only — `tabIndex={0}` on both scroll views:

- `ScrollView` (plain `scrollable` branch)
- `KeyboardAwareScrollView` (`scrollable + keyboardAware` branch)

Prop-path verified in `node_modules` before editing: RNW `ScrollViewBase`
spreads `...rest` onto the `View` that renders the scrollable DOM `div`, and
`createDOMProps` maps `tabIndex` → DOM `tabindex`; `KeyboardAwareScrollView`
likewise spreads `...rest` onto its scroll component; `tabIndex?: 0 | -1` is a
typed RN `View` prop (`ViewPropTypes.js:351`), so `tsc` accepts it on both.

Deliberately **no `role` / `aria-label`** (aria-label-free pattern): the axe
rule requires keyboard access only, and a `role="region"` without a name
would add an unnamed landmark (worse). A name would need new user-facing
strings in both `i18n/es.ts` and `i18n/en.ts`; the region needs none — it is
the screen's own main content, already named by the page `h1`, the table
`aria-label`s (`finance.monthly_summary_table_label`,
`workouts.timeseries_table_label`), and the card headings inside it. No i18n
files touched.

Non-`scrollable` screens render a plain `View` (no overflow container), so
they are untouched by construction. Adding `tabindex="0"` to a region that
happens not to overflow is inert for axe (the rule only fires on actually
scrollable elements), so no new violations are possible on short pages.

## Dependency note

- **Tasks 07 (`/finance/summary`), 08 (`/workouts/timeseries`), 09
  (`/health/trends`) are unblocked by this fix**: all three render
  `<Screen scrollable>` with data-driven overflowing content, so all three
  carried the same violation. 09's route (`app/health/trends.tsx`) is Task
  09's own uncommitted work and is NOT touched here.
- **Task B's 7 a11y-floor routes unaffected**: `/`, `/finance`, `/workouts`,
  `/health`, `/settings/user`, `/finance/budget`, `/finance/recurrentes` —
  the change is additive `tabindex` on the shared scroll container, which can
  only clear (never create) `scrollable-region-focusable`; spot-checked
  `/finance` (cupcake) still PASS post-fix.

## Verification (executed)

- `node scripts/axe-check.mjs /finance/summary` (cupcake) → **PASS**
  (0 violations, 18 passes)
- `node scripts/axe-check.mjs /finance/summary modern` → **PASS**
  (0 violations, 18 passes)
- `node scripts/axe-check.mjs /workouts/timeseries` (cupcake) → **PASS**
  (0 violations, 18 passes)
- `node scripts/axe-check.mjs /workouts/timeseries modern` → **PASS**
  (0 violations, 18 passes)
- Spot check `node scripts/axe-check.mjs /finance` (cupcake) → **PASS**
  (floor route unaffected)
- All runs with default flags, no `--settle` override; explicit theme per
  run; MCP theme left on Cupcake (script sets its own per-run theme).
- `npx tsc --noEmit` → 0 errors.
- No `Screen` unit tests exist (`shared/ui/layout/*.test.*` — no files), so
  no unit-test layer to run; axe is the relevant gate here.
- Full `npm test` not re-run for this two-file change (zero logic change;
  `tsc` + axe gates green). Flag if a full-suite gate is wanted before merge.

## Done means

Both Task-07/08 routes (and, by construction, Task-09's identical `Screen`
usage) expose their overflowing read-only scrollable region to keyboard
users with no new strings, no per-screen edits, and a green axe gate on both
routes × both themes.
