# Foundation batch — token contract + ThemeProvider + shell + hook conventions + gate harness

Plan: `docs/architecture/FRONTEND_REBUILD_PLAN.md` §4, §5, §6.1. Auth: §7 Q4
(modern-only + single token contract; `victorianTokens.ts` reference-only).
No domain UI in this batch. Branch: `frontend-rebuild-foundation`.

## 0. `isModern` consolidation (22 files, 1 line each) — DONE

`themeName === 'modern'` → `themeName !== 'cupcake'` in every component that
branches on it. Citation: Q4 (Victorian is reference, not a parallel system).
Behavior: identical pixels for current `modern` and stored-`cupcake` users;
`modern-dark` inherits the token-driven modern visuals instead of the
Victorian double-border ornament. Files: `shared/ui/components/{Input,
IconButton, Button, BottomNav, ThemedFrame, ThemedCard, Badge, Card, Chip,
SwipeableTabs, sheets/{PickerField,TimePickerField,EntityPickerField,
TimePickerField.web,DatePickerField.web,DatePickerField,PickerSheet}}`,
`domains/{workouts/components/{DayCard,WorkoutSectionChips},
finance/components/{FinanceSectionChips,transactions/SplitTransactionSheet},
health/components/HealthSectionChips}`.

## 1. Single token contract (`shared/ui/theme/themes.ts`) — DONE

`ThemeColors` is the contract: every key required (no `?`), documented as
"the only surface components may read, via `useTheme()`". New slot
`chart: { income, expense, savings, investment, neutral, grid }` (plan §4.4:
pillar/budget-status/health-trend colors draw from contract slots so dark
mode inherits correctness). modern-light chart values = current
`PILLAR_COLORS` (no pixel change); component migration to the slot happens
in the Finance/Health batches, not here. `tokens.ts` (spacing/radius/type/
shadow/overlay) unchanged — dimension system, not color.

## 2. Modern-only + real dark mode — DONE

- `ThemeName = 'cupcake' | 'modern' | 'modern-dark'`. `cupcake` definition
  kept (deprecated comment) so stored `cupcake` values resolve without a
  crash — but it is NOT in the active list, NOT the default, NOT axe-gated.
- Active list (`THEME_SEQUENCE`, `availableThemes`): `['modern',
  'modern-dark']`. `DEFAULT_THEME = 'modern'` (was `'cupcake'`).
- `modern-dark`: full value-set for the contract, AA-targeted (verified by
  `themes.contrast.test.ts`, extended with dark cases).
- `modern` light values byte-identical (no pixel change on default switch
  for existing modern users; stored-cupcake users keep cupcake until they
  switch — no data migration, no crash).
- `bubble`: `modern-dark` reuses `modernBubble` (documented; bubble visuals
  revisited in domain batches if needed).
- `useWallpaper` unchanged (cupcake-only path).

## 3. Screen shell audit — DONE (re-adopt, per plan §8)

Existing shell re-adopted deliberately, no rewrite: `ScreenHeader`,
`ThemedFrame`, `RouteErrorBoundary`, `EmptyState`, `Skeleton`,
`shared/ui/layout`. Audit: zero hex/rgba literals in
`ScreenHeader`/`ThemedFrame`/`EmptyState`/`RouteErrorBoundary`/`layout`
(grep-verified) — all color via `useTheme()`/classes. `Skeleton`'s 2 failing
tests are pre-existing baseline failures (stub `ScreenSkeleton`), untouched.

## 4. Hook conventions (for all domain batches) — normative

- One query-hook per screen, named `use<Screen>Data`, reading repositories
  (never Convex, never SQL in components). Derived-only domains (home,
  activity) compose screen queries; they fetch nothing themselves.
- Reactive plumbing kept and reused: `useStaleWhileRevalidate` (+ shared
  `queryRuntime` namespace `swr:<user>:<queryKey>:<resource>`),
  `useWriteCount(table-scoped)` driving `refreshKey`, `useCachedQuery` for
  Convex-only (social/auth) reads.
- **Per-entity invalidation invariant (binding, per kickoff condition 2):**
  each screen hook subscribes narrow `useWriteCount([...tables...])` scopes
  per entity (pattern: `transactionInvalidationScopes.test.ts`); a collapse
  of N hooks into 1 must preserve the narrow scopes, never degrade to a
  full-screen refetch on a single-entity write. Reviewer verifies by hand
  each Finance batch (what re-fetches after a single-entity write).
- Compute-in-hook for missing aggregates (Q6); pure domain modules
  (`goalPace`, `installmentGroups`, `annualProvisioning`, …) untouchable —
  rewrites are adapters around the call (kickoff condition 1).

## 5. Gate harness — DONE (`scripts/rebuild-gate.mjs`)

`node scripts/rebuild-gate.mjs <batch> [--axe]` runs tsc + lint + full
vitest, diffs the failing-file set against
`docs/tasks/frontend-rebuild/<batch>/baseline.txt`, fails on any NEW
failure; `--axe` adds the 7 gate routes
(`/`, `/finance`, `/workouts`, `/health`, `/settings/user`,
`/finance/budget`, `/finance/recurrentes`) × modern + modern-dark, 0
violations. No Victorian gate (Q4).

## Gates (this batch)

- [x] `npx tsc --noEmit` exit 0
- [x] `npm run lint` clean (baseline: 0 errors / 2 pre-existing
  `import/no-duplicates` warnings in `app/_layout.tsx`)
- [x] `npx vitest run` — no new failures vs live baseline (15 failed /
  1961 passed pre-change; post-change 15 failed / 1976 passed, same 10
  files, +15 new passing tests; see `../STATE.md` and `baseline.txt`)
- [x] axe sweep 7 routes × modern/modern-dark — 0 violations
- [ ] independent-review note in STATE.md before Fitness

### Deviations from this spec (recorded, authorized by the binding gates)

1. `domains/settings/components/ThemeSelector.tsx` — picker cards now render
   with the previewed theme's own `text`/`primary` ink instead of the current
   theme's ink. Cause: modern-dark joining the active list (spec §2) exposed
   cross-theme pairs that fail AA (modern text on the modern-dark card 1.3:1,
   modern-dark text on the modern card 1.08:1) — `/settings/user` axe gate
   (spec §5 / rule 7) would not pass without it. No other picker behavior
   changed.
2. `shared/ui/victorian/OvalFrame.tsx` — the frame interior (the backdrop
   `ProfileCard` initials render on) uses `colors.card` for non-cupcake
   themes; the hardcoded Victorian cream fails AA under modern-dark primary
   (1.63:1, `/settings/user` axe gate). Cupcake keeps the original value
   (`themeName !== 'cupcake'` pattern, spec §0); the decorative rings are
   untouched.
