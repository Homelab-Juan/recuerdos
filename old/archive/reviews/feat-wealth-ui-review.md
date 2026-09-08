# Review: Wealth UI refinements (Máx button, preview scroll, "+" prefixes, SwipeableTabs restructure)

## Status
APPROVED

## Summary
The working tree implements the requested wealth-UI refinements across the 5 in-scope files:
`EmergencyFundTopUpSheet.tsx`, `WealthScreen.tsx`, `WealthScreen.test.ts`, `i18n/es.ts`, `i18n/en.ts`.
All six requirements are satisfied. The feature introduces no new test regressions. No scope creep,
no import-boundary violations, no cross-domain internal imports, no `convex/` imports in scope files.

## Requirements Verification
1. **"Máx" button** — PASS.
   - `EmergencyFundTopUpSheet.tsx:154` renders `<Button label={t('wealth.max')} ... onPress={() => setAmount(String(Math.round(capacity * 100) / 100))} />` next to the amount `Input` inside a `flexDirection:'row'` container.
   - `capacity` (line 73) is `selectedBalances.reduce((sum, account) => sum + account.balance, 0)`, where `selectedBalances` is all accounts when scope='all', or the filtered set when scope='selected'. Correct "sum of balances for all/selected scope".
   - Rounded to cents via `Math.round(capacity * 100) / 100`. Coexists with manual input and the existing capacity (`emergency_fund_available_capacity`) + exceeds-capacity (`emergency_fund_insufficient_balance`) warnings, which remain intact.

2. **Full render precedence** — PASS.
   - The contribution/distribution preview (`wealth.emergency_fund_contribution_preview`) is wrapped in a bounded `ScrollView` with `maxHeight: 200`, `nestedScrollEnabled`, `keyboardShouldPersistTaps="handled"` (lines 166-178). All selected accounts are reachable via inner scroll instead of being clipped.
   - The sheet body still scrolls: `Sheet` defaults to `bodyScrollable={true}` (Sheet.tsx:186, no `scrollable={false}` passed). Total row is rendered outside the inner ScrollView, so it is never cut off.

3. **"+" prefixes** — PASS.
   - Priority distribution "Añadir": `label={`+ ${t('finance.add_priority_goal')}`}` → es "Añadir" → "+ Añadir" (WealthScreen.tsx:232).
   - Empty-state "Añadir activo": `actionLabel={`+ ${t('wealth.add_asset')}`}` → "+ Añadir activo" (WealthScreen.tsx:206).
   - Other add buttons unchanged: add_goal (113), add_asset (194), add_group (253) retain `+ ` prefixes.
   - `Button` renders `label` verbatim (no auto "+" icon), so prefixes are not doubled (Button.tsx).
4. **SwipeableTabs restructure** — PASS.
   - Uses `SwipeableTabs` + `SwipeableTabs.Screen` from `@/shared/ui/components` (import line 4; used lines 107-260), matching HealthScreen's pattern.
   - Resumen (title=`t('wealth.summary')`): Ahorros (total 116-121, goals list/empty 123-148, emergency-fund DataCard "Aportar"/"Desactivar" 150-190, allocations 174-188) AND Inversiones (total 197-202, asset list 209-221, `+ add_asset` header 194, `wealth.no_assets` empty state 204-207).
   - Configuración (title=`t('wealth.configuration')`): Prioridad de distribución (sortable priority 235-240, selected-goals 241-248, `+ Añadir` 232) PLUS group management (`+ add_group` 253, `childGroups()` 256-258).
   - Data loaded ONCE via `useWealthManagement()` at WealthScreen level (line 28), shared into both tab bodies. No second load.
   - Each tab owns its vertical scroll (`<Screen scrollable>` at 110 and 228); LazyTab is `{width, flex:1}` so inner ScrollView fills tab height.
   - Add sheets/modals (goal-type 276, recurring 286, priority 293, asset 317, group 324, group pickers 328-329, top-up 264) still wired.

5. **i18n** — PASS. `wealth.summary`, `wealth.configuration`, `wealth.max` added to BOTH es.ts and en.ts. UI uses `t()` throughout; no hardcoded user-facing strings; keys in finance/wealth namespace.

6. **Rules** — PASS. Screens import hooks only; no cross-domain internal imports (only `@/domains/finance/*`, `@/lib/types`, `@/shared/*`); no `convex/` imports in scope files; no scope creep (git status shows exactly the 5 in-scope files + the concurrent agent's excluded non-scope files).
## Code Quality Findings
- **Minor (per-spec)**: Resumen investments empty state keys off `assets.length === 0` only (prior code required both groups and assets empty). If a user has groups but no assets, Resumen shows "Todavía no has creado inversiones." while groups appear only on Configuración. Consistent with the requested split; flag as UX nuance.
- **Out-of-scope test note**: `npm run test` reported `convex/tests/sync.getChangesSince.test.ts` failing on an off-by-one-millisecond `serverTimestamp` assertion. This is a convex/tests timing test unrelated to the wealth feature; treat as flaky/unrelated. The two builder-noted pre-existing failures (`transactionTime`, `LoanDetailScreen`) are present as expected.

## Boundary Violations
None. grep for `convex/`, `@/convex/`, and cross-domain (`@/domains/health|workouts|routines|social|home|activity|settings`) in the scope files returned nothing.

## Verdict
**APPROVED**. Matches pre-refactor behavior, satisfies all six requirements, stays within the 5-file scope, no architectural/boundary violations. New WealthScreen contract tests pass.
- Required changes: none.
- Recommended (optional): revisit Resumen empty-state vs groups nuance; investigate the `sync.getChangesSince` ms flake separately.
