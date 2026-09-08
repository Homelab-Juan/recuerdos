# perf-15 Health measurement write-path review

## Verdict

**PASS_WITH_COMMENTS**

## Scope reviewed

- `domains/health/hooks/useHealthSettings.ts`
- `domains/health/hooks/useHealthSettings.test.ts`

Other dirty-worktree files were unrelated concurrent changes and were not
reviewed or modified.

## Findings

- Measurement selection updates synchronously through the refs and React state
  before persistence is scheduled, so the chip can render its new selected
  styling without waiting for SQLite.
- `requestAnimationFrame` coalesces taps arriving before the frame callback. The
  callback reads `pendingMeasurementFieldsRef.current`, so the latest selection
  is persisted rather than the selection from the first tap.
- The focused persistence path performs one measurement-tracker list read and
  then either updates that tracker or creates it. It does not call
  `handleSaveSetup`, read or write weight events, or touch medication/full setup
  persistence.
- Existing runtime invalidation remains driven by the health write counter, and
  the setup hydration effect retains the optimistic measurement selection until
  the refreshed SQLite snapshot reflects it.
- Existing public hook APIs are preserved; the new callback remains a
  `(field: string) => void` interaction handler. No unrelated files are part of
  the task diff.

One non-blocking comment remains: taps arriving after the scheduled frame has
started can schedule another frame while the first measurement write is still
in flight. This is bounded and does not reintroduce the heavyweight setup save,
but a later write-queue refinement could serialize/coalesce writes across frame
boundaries as well.

Targeted ESLint still reports the pre-existing
`react-hooks/set-state-in-effect` error in the setup hydration effect at
`useHealthSettings.ts:153`; the reviewed measurement write-path changes add no
new lint errors.

## Validation

- Focused Health tests: **2 passed**
- Full Health test directory: **12 passed**
- Targeted ESLint: **no new errors**; 1 pre-existing error noted above
- Domain boundaries: **passed**
- Sync validation: **passed**
- Scoped `git diff --check`: **passed**

## Safe-to-stage files

- `domains/health/hooks/useHealthSettings.ts`
- `domains/health/hooks/useHealthSettings.test.ts`

No application files were staged or committed by this review.
