# Schema ↔ UI gaps

Catalog of Convex schema fields with no UI path to set or view them, found
during active functional exploration of the seeded dev account
(e2e-dev@recuerdos.local). One line per gap. No build recommendations —
just the gap, catalogued.

Seed: `npm run seed:dev-account` (trigger-aware; see Task S notes).

## Finance

- `finance_transactions.participants` is accepted by the Convex schema and transaction create/update payloads, but Finance has no form control, setter, or row/detail rendering path to create or view participant shares.
- `finance_transactions.externalRef` is accepted by the Convex schema and transaction create/update payloads, but Finance has no form control, setter, or row/detail rendering path to create or view an external reference.
- `finance_transactions.tags` is accepted by the Convex schema and transaction create/update payloads, but Finance has no form control, setter, filter, or row/detail rendering path to create or view transaction tags.

## Fitness

- `fitness_exercises.deletedAt` has no UI path to view the tombstone state; exercise deletion is exposed only as removal.
- `fitness_workouts.externalId` has no UI path to set or view the HealthKit/external source identifier.
- `fitness_workouts.healthKitData.intensity` has no UI path to view the imported workout intensity.
- `fitness_workouts.healthKitData.temperature` has no UI path to view the imported workout temperature.
- `fitness_workouts.healthKitData.humidity` has no UI path to view the imported workout humidity.
- `fitness_workouts.healthKitData.heartRateData` has no UI path to view the imported heart-rate time series.
- `fitness_workouts.healthKitData.activeEnergyData` has no UI path to view the imported active-energy time series.
- `fitness_workouts.source` has no UI path to set or view the imported workout source.
- `fitness_workouts.deletedAt` has no UI path to view the imported workout tombstone state; deletion is exposed only as removal.

## Health

(empty — Task H appends here)
