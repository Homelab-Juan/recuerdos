# wealth-emergency-fund-account-breakdown — Wealth account allocation details

Status: awaiting-review
Owner: Orchestrator
Dependencies: existing local-first emergency-fund repository and wealth screen

```
workstream: wealth
design: done
build: done
review: pending
verification: pending
next: run final review + release-gate verification, then record completion
auto-continue: yes
```

State: core sheets already in tree — `EmergencyFundDetailSheet.tsx`,
`GoalContributionSheet.tsx` (commits `5e5e50f7`, `617cc005`, `c853e293`).
Remaining: final review + release-gate verification, then record completion.

## Objective

Let users inspect emergency-fund allocations by account and contribute extra
savings to any savings goal. Goal contributions are recorded as excluded-from-
budget transactions so the reserved amount reduces the source account balance
and remains part of the existing transaction-based goal progress.

## Scope

- Add a themed detail sheet using the existing local snapshot data.
- Make the emergency-fund card open the sheet.
- Keep top-up, deactivation, and allocation persistence unchanged.
- Add Spanish and English copy plus source-contract coverage.
- Add an account-selection contribution sheet for every savings goal.
- Add a one-tap "Todos" action to select every named savings goal as a
  withdrawal source.
- Show unallocated savings as the system goal "Ahorro general" in Patrimonio.
- Record contributions to "Ahorro general" as excluded-from-budget savings
  transactions without introducing a synthetic foreign key.

## Acceptance

- Tapping the card opens a breakdown with account names and amounts.
- Repeated allocations for one account are summed.
- Empty and inaccessible/legacy account IDs remain understandable.
- Goal contributions cannot exceed the selected accounts' current balances.
- Goal contributions are linked to the goal and excluded from budget planning.
- "Ahorro general" is visible with its current amount and contribution action.
- "Todos" selects all available named savings goals in the withdrawal editor.
- Existing wealth and emergency-fund tests continue to pass.
