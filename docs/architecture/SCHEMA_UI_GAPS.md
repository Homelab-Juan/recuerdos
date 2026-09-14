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

- `health_trackers.lastEventAt` has no UI path to set or view the tracker-level last-event timestamp.
- `health_trackers.archivedAt` has no UI path to archive a tracker or view its archived timestamp.
- `health_events.trackerId` has no UI path to view the referenced tracker identifier; history shows the event category but not the tracker relation.
- `health_events.trackerType` has no UI path to set or view the stored tracker-type field independently of the event payload/category.
- `health_events.parentEventId` has no UI path to view the stored parent-event identifier for injection side-effect records.
- `health_events.cycleDay` has no UI path to view the stored cycle-day field as an event field; the injection history renders derived day status instead.
- `health_events.cycleLength` has no UI path to view the stored cycle-length field as an event field; the injection history renders the cycle timeline without the raw value.
- `health_events.source` has no UI path to set or view the event source.
- `health_events.deletedAt` has no UI path to view the event tombstone state; deletion is exposed only as removal.
- `health_tracker_items.trackerId` has no UI path to set or view the referenced tracker identifier.
- `health_tracker_items.trackerType` has no UI path to set or view the tracker-item type.
- `health_tracker_items.parentId` has no UI path to set or view the parent tracker-item relation.
- `health_tracker_items.name` has no UI path to set or view a tracker-item name.
- `health_tracker_items.status` has no UI path to set or view the active/archived tracker-item status.
- `health_tracker_items.attributes` has no UI path to set or view tracker-item attributes.
- `health_tracker_items.tags` has no UI path to set or view tracker-item tags.
- `health_tracker_items.archivedAt` has no UI path to set or view the tracker-item archived timestamp.
- `health_tracker_items.deletedAt` has no UI path to view the tracker-item tombstone state.
