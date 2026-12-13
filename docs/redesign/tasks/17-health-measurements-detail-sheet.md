# 17 — Health Measurements page + detail sheet

Binding decisions: D1 (detail is a sheet, not a route), D8 (sheet primitive task 09), D3. Read
first: DECISIONS.md D1/D8, SPEC.md (Health/Measurements), FINDINGS.md §5.

## Goal
Routed `/health/measurements`: paginated history list (existing `MeasurementRow`); "View this
measurement" opens the existing detail content in a Sheet — from both this list and the Summary
hero (task 15 interim inline detail is removed here).

## Likely files
- new `web/src/health/pages/HealthMeasurementsPage.tsx`
- `web/src/health/HealthPanel.tsx` (`MeasurementDetail` inline rendering removed from summary;
  extract `MeasurementDetail` into the sheet without content changes)
- `web/src/health/api.ts` only if pagination needs a typed next-cursor surface (it exists:
  `fetchMeasurementEvents({limit, cursor})` → `nextCursor`)
- `web/src/copy/en.ts`; health e2e spec updates (D7)

## Steps
1. List page: `h1` "Measurements"; initial page of events via the provider/API (limit 20 as today
   where used), descending as recorded; each row = existing `MeasurementRow`
   (`health-event-row` testid preserved) with weight/composition summary texts and completeness
   chip — unchanged derivations. "Load more" button (`health-events-load-more`) when
   `nextCursor` present, appending pages; honest empty state when no events (reuse
   `health-empty` copy rules, no device button duplication — link to `/health/settings` interim
   per task 15 state until 18).
2. Detail sheet: Sheet (task 09) hosting the current `MeasurementDetail` content verbatim
   (weight hero, all values with provenance/calculation text, ingested/recorded times,
   `health-detail`, `health-detail-weight`, `health-detail-ingested` testids preserved inside the
   sheet). Remove the inline detail + back-button flow from the Summary page; the hero's "View
   this measurement" (`health-latest-view-btn`) now opens this sheet (shared state via the health
   provider or a small context — pick one, document it).
3. Loading/error states inside the sheet stay as today (`health-detail-loading`,
   `health-detail-error`); closing returns focus to the invoking row/button.
4. Update health e2e same-commit: detail flow now asserts sheet open/close (Esc + close button)
   at desktop width; mobile bottom-sheet assertion optional here (task 20 sweep covers 390px).

## Acceptance criteria
- History lists real recorded events only (no placeholders), Load more walks the cursor without
  duplicates; empty state honest.
- Detail opens as sheet from list row and from Summary hero; content identical to today's inline
  detail (same values, same provenance/time notes); Esc/close returns focus to the trigger.
- No inline detail remains on Summary; health e2e green with same-commit updates.

## Gates
- Fast: typecheck, lint, Vitest.
- E2E (relevant): `bash web/e2e/run-health-e2e.sh` — same-commit spec updates per D7.

## Out of scope
- Health Settings (18), trends changes (16), detail content/format changes, pagination API changes.

## Amendment A9 — health scope restraint (binding)

**A9. Health scope restraint (tasks 15 to 18).** The native iOS payload is not frozen and the Health backend defines what exists. Build UI only from fields the current API returns. A metric the API does not return is absent, not placeholdered. "Show trend" links appear only for metrics with a series. No new Health endpoints.

Acceptance addendum for this task: list rows and the detail sheet render only fields the current API returns for that event (absent values stay absent — no placeholder zeros or invented metrics); no new Health endpoints, no client-side derivation of unreported values.

Then update PROGRESS.md, commit, stop.
