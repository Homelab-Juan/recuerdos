# 15 — Health Summary page

Binding decisions: D6b (provider consumption), D3, D8. Read first: DECISIONS.md D3/D6/D8,
SPEC.md (Health/Summary), FINDINGS.md §5. Full gate set at this task (D7).

## Goal
Routed `/health/summary` from the provider (task 04): paired-scale pill + Refresh, latest weight
hero, five composition cards with Trend links, More metrics list, compact weight chart with
"Open Trends". The trends card itself stays in the legacy panel until task 16 (interim routing).

## Likely files
- new `web/src/health/pages/HealthSummaryPage.tsx`
- `web/src/health/HealthPanel.tsx` (summary sections removed; remainder interim for 16/17)
- `web/src/health/useHealthData.ts` (lift `trendKind` selection here if Trend links need it — 16)
- `web/src/copy/en.ts`; health e2e spec updates (D7)

## Steps
1. Header: `h1` "Summary" (health domain context via navbar); device pill from existing
   `deviceSummary()` text ("Scale paired · active \<time\>" / honest unpaired state) + Refresh
   button (`health-refresh-btn`, provider `refresh()`, loading state preserved).
2. Latest weight hero: preserve testids/content rules — `health-latest`, value
   (`health-latest-weight`, 2-decimal formatting unchanged), recorded time + timezone
   (`health-latest-date`, time.ts untouched), "Measured by the scale" provenance chip,
   diff/no-earlier-weigh-in copy (`health-weight-diff` incl. "No earlier comparable weigh-in
   yet" when true), null-UTC note (`health-latest-nullutc-note`/`health-latest-nullutc`),
   "View this measurement" (`health-latest-view-btn`) — detail page/sheet arrives in task 17;
   interim keep the existing inline `MeasurementDetail` rendering on this page when selected.
3. Body composition: five cards for `PROMINENT_COMPOSITION` (`health-composition-card-<kind>`),
   each with value/unit (existing formatting) and a Trend link → `/health/trends` that also sets
   the Trends metric (lift the selected metric into the health provider, task 04 extension, so
   the link works without route params per D1). Partial-failure/empty alerts
   (`health-composition-partial-failure`, `-unavailable`, `-empty`) preserved verbatim in behavior.
4. More metrics list: secondary kinds with points (`health-composition-secondary-<kind>`) —
   impedance, bone mass, BMR, visceral fat index, metabolic age as reported.
5. Compact weight chart: existing `TrendChart` for weight at small height + "Open Trends" link →
   `/health/trends`. Keep `health-panel` testid on the page root for e2e compatibility (rename
   only with same-commit spec updates).
6. Empty/unpaired state (`health-empty`): button navigates interim to `/settings` (device card
   still there until task 18) — update in 18; note it in PROGRESS.

## Acceptance criteria
- `/health/summary` matches SPEC at 1280px and 390px in both themes; hero/composition values and
  provenance/UTC notes identical to today for the same data.
- Trend links land on Trends with the right metric preselected (verified in task 16; the provider
  state must already work here).
- Refresh, error/retry (`health-error`, `health-retry-btn`) and session-expired behavior unchanged;
  health e2e green with same-commit updates.

## Gates
- **Full gate set (D7):** typecheck, lint, Vitest, `go vet ./...`, `go test ./...`,
  `make docs-check`, all four e2e scripts. Record outcomes in PROGRESS.md note.

## Out of scope
- Trends page (16), Measurements list/detail sheet (17), Health Settings move (18), data/API
  changes, metric/format changes.

## Amendment A9 — health scope restraint (binding)

**A9. Health scope restraint (tasks 15 to 18).** The native iOS payload is not frozen and the Health backend defines what exists. Build UI only from fields the current API returns. A metric the API does not return is absent, not placeholdered. "Show trend" links appear only for metrics with a series. No new Health endpoints.

Acceptance addendum for this task: composition/secondary cards and Trend links render **only** for metrics the current API returns with data/series (per existing `PROMINENT_COMPOSITION`/secondary discovery rules) — absent metrics are absent, never placeholder cards with invented zeros; no new Health endpoints.

Then update PROGRESS.md, commit, stop.
