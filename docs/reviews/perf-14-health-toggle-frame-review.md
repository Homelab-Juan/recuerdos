# perf-14 Health toggle frame-priority review

## Verdict

**PASS_WITH_COMMENTS**

## Scope reviewed

- `domains/health/hooks/useHealthSettings.ts`
- `domains/health/components/setup/HealthSetupCard.tsx`
- `domains/health/HealthSettingsScreen.tsx`
- `domains/health/hooks/useHealthSettings.test.ts`

Unrelated finance, i18n, repository, type, and runtime changes in the dirty
worktree were not reviewed or staged.

## Findings

- Measurement selection is updated synchronously through the hook refs and
  React state before persistence is scheduled.
- The setup card now delegates measurement-chip presses to the explicit
  optimistic callback, so it no longer invokes the full save in the press
  handler.
- Persistence is scheduled with `requestAnimationFrame`, which is available
  in the app's React Native/web runtime and is already used elsewhere in the
  project. The frame handle is cancelled on unmount.
- Multiple taps before the scheduled frame reuse one frame callback and the
  callback reads the latest measurement ref, preserving the latest selection.
- No arbitrary timeout, network, Convex, or new asynchronous dependency was
  introduced. Existing medication handling, setup saving, runtime
  invalidation, and stale-snapshot protection remain intact.
- The public callback type remains `(field: string) => void`; the screen and
  card are wired consistently.

One non-blocking issue remains: targeted ESLint reports the pre-existing
`react-hooks/set-state-in-effect` error in the setup hydration effect at
`useHealthSettings.ts:153`. The reviewed frame-priority code adds no lint
errors; the existing error should be handled in a separate cleanup task.

The current implementation coalesces taps occurring before the animation
frame. Taps arriving after that frame has begun can schedule another save while
the first save is still in flight; this is not a blocker for the requested
frame-ordering behavior, but a future write-queue refinement could eliminate
that redundant work.

## Validation

- Focused Health tests: **2 passed**
- Targeted ESLint: **0 new errors**; 1 pre-existing error noted above
- Domain boundaries: **passed**
- Sync validation: **passed**
- Targeted `git diff --check`: **passed**

## Safe-to-stage files

- `domains/health/hooks/useHealthSettings.ts`
- `domains/health/components/setup/HealthSetupCard.tsx`
- `domains/health/HealthSettingsScreen.tsx`
- `domains/health/hooks/useHealthSettings.test.ts`

No application files were edited, staged, or committed by this review.
