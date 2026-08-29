# perf-11 health runtime review

## Verdict

**PASS_WITH_COMMENTS**

Final reviewer pass: the previously reported disabled-timeline loading
regression is corrected. The hook now returns `isLoading: false` when
`enabled` is false, restoring the prior public contract. The remaining
comment is limited to pre-existing lint debt in the settings hook.

The health dashboard, timeline, and settings hooks use the shared user-scoped
`queryRuntime` and preserve successful local data while a refresh is in flight.
The focused tests, domain-boundary check, sync check, and diff check passed.

## Reviewed scope

- `domains/health/hooks/useHealthDashboard.ts`
- `domains/health/hooks/useHealthTimeline.ts`
- `domains/health/hooks/useHealthSettings.ts`
- `domains/health/hooks/useHealthDashboard.test.ts`
- `domains/health/hooks/useHealthTimeline.test.ts`
- Existing public consumers of the three hooks

## Findings

### Passed

- Dashboard keys include the authenticated user and `todayKey`:
  `user:{userId}:health.dashboard:v1:day={todayKey}`.
- Timeline keys include every loader input: authenticated user, `enabled`,
  day, limit, and injection-cycle inclusion.
- Settings data is user-scoped with a stable setup key. Its loader reads only
  user-scoped tracker/event data, so no additional parameter is omitted.
- All three hooks use `useQueryRuntime`; concurrent requests for the same key
  therefore use the runtime’s in-flight deduplication, and snapshots are
  available before a new component performs another SQLite read.
- Refresh and write counters invalidate the matching runtime key. The runtime
  retains `snapshot.data` while refreshing and preserves it if a refresh fails.
- Empty results remain valid data: timeline returns empty arrays and settings
  can return an unconfigured setup object, rather than conflating an empty
  SQLite result with an unresolved query.
- Public return shapes used by dashboard, history, and settings screens remain
  intact, including `isLoading`, `isRefreshing`, `error`, `refetch`, and the
  existing domain values.
- The changes remain within the health domain and introduce no Convex or
  cross-domain imports.

### Resolved: disabled timeline loading semantics

The initial review identified a regression where a disabled timeline could
remain in a loading state. The corrected implementation uses enabled-aware
semantics:

```ts
isLoading: enabled && (snapshot === undefined || (data === undefined && snapshot.isRefreshing))
```

Disabled timelines therefore report `isLoading: false`; enabled timelines
retain first-load and stale-refresh behavior. The loader’s explicit empty
result while disabled remains harmless and preserves the hook’s stable return
shape.

## Validation evidence

- Focused health hook tests: **6 passed** (`useHealthDashboard.test.ts` and
  `useHealthTimeline.test.ts`; no dedicated settings test exists), including
  the corrected disabled-timeline contract assertion.
- ESLint on reviewed files: **failed with 1 existing error and 5 warnings**.
  The error is the pre-existing synchronous form-state synchronization in
  `useHealthSettings.ts` at the setup-to-form effect. The five dashboard
  unused-variable warnings also predate this snapshot change. No new runtime
  lint violation was identified.
- `npm run check-domains`: **passed**.
- `npm run check-sync`: **passed**.
- `git diff --check`: **passed**.
- Full typecheck was not run for this review; repository baseline already has
  unrelated TypeScript failures documented in `docs/refactor-state.md`.

## Follow-up

The disabled-timeline regression is resolved. A behavioral hook test covering
disabled, empty, cached-refresh, and failed-refresh states would still improve
coverage before extending the runtime migration, but no application-code or
scope issue blocks acceptance of this slice.
