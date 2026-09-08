# Phase C Read Manifest

Minimum opening set for each remaining scope. Scope 2 is excluded from this
manifest because its in-flight output is deliberately pending.

## Scope 3: partial drawdown workflow

- **Must read fully:** `docs/tasks/finance-sinking-funds-replacement-phase-c.md` — Scope 3 and acceptance criteria.
- **Must read fully:** `lib/finance/annualProvisioning.ts` — `obligationCycle` contract and `partialDrawdown` shape.
- **Must read fully:** `lib/repositories/finance/emergencyFundRepository.ts` — post-Scope-2 `drawDown` API and guards.
- **Must read fully:** `domains/finance/hooks/useWealthManagement.ts` — drawdown callback/reload path.
- **Grep/reference only:** `domains/finance/screens/WealthScreen.tsx` — due-date offer placement.
- **Grep/reference only:** `domains/finance/screens/RecurrentesScreen.tsx` — recurring-row offer placement.
- **Grep/reference only:** `lib/repositories/finance/transactionRepository.ts` — ordinary payment transaction fields.
- **Grep/reference only:** `lib/repositories/finance/emergencyFundRepository.test.ts` — drawdown guard/write assertions.

## Scope 4: catch-up and top-up offer

- **Must read fully:** `docs/tasks/finance-sinking-funds-replacement-phase-c.md` — Scope 4 and acceptance criteria.
- **Must read fully:** `lib/finance/annualProvisioning.ts` — cycle state and shortfall calculation.
- **Must read fully:** `domains/finance/components/AnnualProvisioningCard.tsx` — existing per-obligation state presentation.
- **Must read fully:** `domains/finance/components/wealth/EmergencyFundTopUpSheet.tsx` — top-up props and confirmation flow.
- **Grep/reference only:** `domains/finance/screens/WealthScreen.tsx` — provisioning reserve card rows/actions.
- **Grep/reference only:** `lib/repositories/finance/emergencyFundRepository.ts` — unchanged `topUp` operation.
- **Grep/reference only:** `lib/repositories/finance/emergencyFundRepository.test.ts` — balance-untouched/top-up behavior.

## Scope 5: cycle reset

- **Must read fully:** `docs/tasks/finance-sinking-funds-replacement-phase-c.md` — Scope 5 and golden acceptance criteria.
- **Must read fully:** `lib/finance/annualProvisioning.ts` — `nextDue`, `quotaForObligation`, and cycle state.
- **Must read fully:** Scope 2 `lib/finance/reserveLedger.ts` after completion — replayed reservations and drawdown effects; currently pending Scope 2 and intentionally unread.
- **Grep/reference only:** `lib/finance/annualProvisioning.test.ts` — existing golden fixtures and injected-`today` conventions.
- **Grep/reference only:** `docs/decisions/ADR-05-provisioning-reserve-ledger-reconciliation.md` — no stored residual/cycle state.

## Scope 6: emergency-withdrawal UX

- **Must read fully:** `docs/tasks/finance-sinking-funds-replacement-phase-c.md` — Scope 6, locked tags, and resolved authorization choices.
- **Must read fully:** `lib/finance/annualProvisioning.ts` — `redistributeAfterWithdrawal` signature and result.
- **Must read fully:** Scope 2 `lib/finance/reserveLedger.ts` after completion — effective pool/replay API; currently pending Scope 2 and intentionally unread.
- **Must read fully:** `domains/finance/components/wealth/EmergencyFundDetailSheet.tsx` — existing detail-sheet structure and props.
- **Must read fully:** `domains/finance/screens/WealthScreen.tsx` — provisioning card and action wiring.
- **Must read fully:** `lib/repositories/finance/transactionRepository.ts` — minimal outflow transaction creation.
- **Grep/reference only:** `domains/finance/hooks/useFundsSource.ts` — generic picker must remain unchanged for provisioning.
- **Grep/reference only:** `lib/types/wealth.ts` — allocation line/purpose fields.
- **Grep/reference only:** `lib/repositories/finance/wealthRepository.ts` — ledger-line read and allocation persistence.
- **Grep/reference only:** `i18n/es.ts` and `i18n/en.ts` — required user-facing strings.

## Scope 7: truthful withdrawal caps

- **Must read fully:** `docs/tasks/finance-sinking-funds-replacement-phase-c.md` — Scope 7 and preservation criteria.
- **Must read fully:** Scope 2 `lib/finance/reserveLedger.ts` after completion — `availableForFund` and legacy attribution; currently pending Scope 2 and intentionally unread.
- **Must read fully:** `domains/finance/hooks/useFundsSource.ts` — current source loading, cap, and emitted line shape.
- **Must read fully:** `lib/repositories/finance/wealthRepository.ts` — bounded ledger-line read.
- **Grep/reference only:** `lib/finance/wealthAccounting.ts` — withdrawal amount semantics.
- **Grep/reference only:** `lib/types/wealth.ts` — `reserveId` and purpose union.
- **Grep/reference only:** `domains/finance/hooks/useFundsSource.test.ts` — preservation and legacy-line cases.
- **Grep/reference only:** `lib/finance/reserveLedger.test.ts` after Scope 2 — derived cap/replay cases; currently pending Scope 2.
