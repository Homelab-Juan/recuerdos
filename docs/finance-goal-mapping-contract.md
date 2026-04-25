# Finance Goal Mapping Contract

Define how finance goals map to the shared tracker primitives.

---

## Overview

Finance goals live in `trackerGoals`. Recurring plans stay in `trackerItems` as `finance_plan` records.

---

## Goal Types

Use `trackerGoals` for target-based goals such as:

- Savings targets
- Debt reduction targets
- Net worth targets
- Budget limits

Each goal stores:

- `title`
- `metricKey`
- `startValue`
- `targetValue`
- `desiredRate`
- `unit`
- `startDayKey`
- `estimatedGoalDayKey`
- `active`
- `config`

---

## Data Model Mapping

| Concept | Field |
|---------|-------|
| Goal name | `title` |
| Goal type | `metricKey` |
| Start amount | `startValue` |
| Target amount | `targetValue` |
| Desired rate | `desiredRate` |
| Unit | `unit` |
| Start date | `startDayKey` |
| Target date | `estimatedGoalDayKey` |
| Active | `active` |
| Config | `config` |

---

## API Surface

The finance goals module exposes:

- `listGoals`
- `listActiveGoals`
- `getGoal`
- `createGoal`
- `updateGoal`
- `deleteGoal`
- `hardDeleteGoal`
- `getGoalProgress`

---

## Progress Calculation

Progress is derived from the current value and the goal target.

- `remainingValue = max(0, targetValue - currentValue)`
- `percentComplete = currentValue / targetValue * 100` when `targetValue > 0`
- `daysRemaining` is derived from `estimatedGoalDayKey` when present

---

## Verification

Goal data is correct when:

1. Reads return `trackerGoals` rows only.
2. Writes create or update `trackerGoals` rows only.
3. Goal progress is computed from current values, not stored duplicates.
4. Plans continue to use `trackerItems`.
