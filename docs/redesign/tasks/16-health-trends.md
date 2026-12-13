# 16 — Health Trends page

Binding decisions: D6b, D3, D8. Read first: DECISIONS.md D3/D6/D8, SPEC.md (Health/Trends),
FINDINGS.md §5. Depends on 15 (summary compact chart + Trend links) and the provider (04).

## Goal
Routed `/health/trends`: metric chips (Weight + five composition metrics), existing range switch
(30 days / 90 days / 1 year / All), large chart, the recorded-measurements/gap note, the
single-measurement state, and three small stats (Latest, Change over range, Measurements in range).

## Likely files
- new `web/src/health/pages/HealthTrendsPage.tsx`
- `web/src/health/HealthPanel.tsx` (trend card removed; legacy remnants shrink further)
- `web/src/health/TrendChart.tsx` / `series.ts` (only if a stat needs a helper — prefer reuse:
  `latestPoint`, `pointsInRange`, `formatScaledDiff`/`formatMetricScaled`)
- `web/src/copy/en.ts`; health e2e spec updates (D7)

## Steps
1. Metric chips: six chips — Weight + `PROMINENT_COMPOSITION` — real buttons with
   `aria-pressed`, selected chip in health accent outline; selection lives in the health provider
   (task 15) so Summary Trend links preselect it. Replace the old select (`health-trend-select`
   testid goes away — update e2e same-commit; new testid `health-trend-chip-<kind>`).
2. Range switch: keep `RANGE_OPTIONS`/`RangeKey` (`30d|90d|1y|all`, default `90d`) and the
   existing segmented control (`health-trend-range` testid preserved), labels via `t()`.
3. Chart: large `TrendChart` for the selected metric/range (gap line-breaks at >90 days already
   in `series.ts`). Heading pattern from mockup: "\<Metric\> · last \<range\>".
4. Note + states, preserving existing copy/testids where the same state renders:
   recorded-measurements-only + gap note (`health-trend-nullutc-note` rules unchanged),
   `trend-empty` ("No measurements in this period."), `health-trend-sparse` single-point state
   ("Only one measurement is recorded so far…") — never draw a fake line through one point.
5. Three stat cards (tabular-nums): Latest (value+unit, 2dp), Change over range (signed diff via
   `formatScaledDiff`; "Not enough data" when fewer than two comparable points), Measurements in
   range (count from `pointsInRange`). Testids: `health-trend-stat-latest|change|count`.
6. Remove the trend card from the legacy panel; `/health/trends` renders this page.

## Acceptance criteria
- Chips switch metric (incl. preselection from Summary Trend links); ranges match previous
  behavior exactly (same series windows, same gap breaking, same null-UTC handling).
- Single-point and empty states render per SPEC with no invented trendline; stats agree with the
  chart's underlying points (spot-check against mockup scenario: one weigh-in → Latest=that value,
  Change="Not enough data", Count=1).
- Health e2e green with same-commit updates (metric selection now via chips).

## Gates
- Fast: typecheck, lint, Vitest.
- E2E (relevant): `bash web/e2e/run-health-e2e.sh` — same-commit spec updates per D7.

## Out of scope
- Measurements page/detail sheet (17), chart library changes, new metrics/ranges, data-layer edits.

## Amendment A9 — health scope restraint (binding)

**A9. Health scope restraint (tasks 15 to 18).** The native iOS payload is not frozen and the Health backend defines what exists. Build UI only from fields the current API returns. A metric the API does not return is absent, not placeholdered. "Show trend" links appear only for metrics with a series. No new Health endpoints.

Acceptance addendum for this task: metric chips appear only for metrics the current API returns a series for (Weight + prominent composition metrics with data, per existing discovery); selecting a metric with no series shows the honest empty state, never a fabricated line; no new Health endpoints.

Then update PROGRESS.md, commit, stop.
