# Modular Life Tracker Architecture

## 1) Objective

Evolve from workout-only to a modular life platform where each tracker (weight, medications, pantry, habits, pets, etc.) is a configuration layer over shared infrastructure.

Design goals:
- Add a new tracker type without changing core tables.
- Keep Convex queries index-first and user-scoped.
- Reuse UI building blocks across tracker types.
- Preserve current workout flows while enabling gradual migration.

## 2) Architecture Principles

1. Configuration over schema: tracker-specific fields live in JSON payloads.
2. Shared primitives: all trackers use the same tracker, event, item, goal, and dashboard modules.
3. Index-driven reads: avoid cross-table fanout and per-item subscriptions.
4. Tenant isolation first: every user-facing table starts with userId and validates auth in mutations.
5. Progressive enhancement: keep specialized workflows (like set logging) as optional tracker plugins, not table forks.

## 3) Proposed Convex Data Model

### 3.1 Tables

Kept from existing design:
- trackerCatalog: global tracker type definitions shipped by product (weight, medication, pantry, etc.).
- userTrackers: per-user enabled tracker instances and UI settings.
- trackerGoals: user-defined goals bound to a tracker instance.
- dashboardLayouts: saved dashboard tabs/presets per user.
- dashboardModules: module instances placed in a layout (chart, list, reminders, alerts, etc.).

Split primitive replacing trackerEntries:
- trackerEvents: time-based, append-style records.
- trackerItems: persistent objects that evolve over time.

### 3.2 Event vs Item Model

trackerEvents (time-series actions):
- weight logged
- workout session completed
- medication injection
- habit completion
- water intake

trackerItems (persistent entities):
- pantry inventory items
- fridge items
- pets
- supplements
- medication catalog/list
- household items
- vehicles

### 3.3 Structured Entry Form Metadata

trackerCatalog.entrySchema should be a structured array of field metadata so the app can generate forms dynamically:

```ts
entrySchema: [
  {
    key: "weight",
    type: "number",
    label: "Weight",
    unit: "kg",
    required: true,
  },
  {
    key: "note",
    type: "text",
    label: "Note",
    required: false,
  },
];
```

Recommended field metadata shape:
- key: field key in event/item payload
- type: text | textarea | number | boolean | select | date | datetime | duration | tags
- label: human-readable label
- required: boolean
- unit: optional (kg, ml, mg, etc.)
- options: optional array for select inputs
- placeholder/helpText: optional rendering hints

### 3.4 Schema Sketch

```ts
import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { authTables } from "@convex-dev/auth/server";

const fieldType = v.union(
  v.literal("text"),
  v.literal("textarea"),
  v.literal("number"),
  v.literal("boolean"),
  v.literal("select"),
  v.literal("date"),
  v.literal("datetime"),
  v.literal("duration"),
  v.literal("tags")
);

const schemaField = v.object({
  key: v.string(),
  type: fieldType,
  label: v.string(),
  required: v.boolean(),
  unit: v.optional(v.string()),
  options: v.optional(v.array(v.object({ label: v.string(), value: v.string() }))),
  placeholder: v.optional(v.string()),
  helpText: v.optional(v.string()),
});

export default defineSchema({
  ...authTables,

  trackerCatalog: defineTable({
    key: v.string(),                      // canonical tracker type key
    name: v.string(),
    icon: v.string(),
    category: v.string(),                 // health, inventory, lifestyle, etc.
    version: v.number(),
    defaultConfig: v.any(),               // JSON-like tracker defaults
    entrySchema: v.array(schemaField),    // structured form metadata
    itemSchema: v.optional(v.array(schemaField)),
    dashboardModuleDefaults: v.array(v.any()),
    active: v.boolean(),
  })
    .index("by_key", ["key"])
    .index("by_active", ["active"]),

  userTrackers: defineTable({
    userId: v.id("users"),
    catalogKey: v.string(),               // references trackerCatalog.key
    name: v.string(),
    icon: v.string(),
    enabled: v.boolean(),
    sortOrder: v.number(),
    lastEventAt: v.optional(v.number()),  // latest trackerEvents.occurredAt for fast activity ordering
    config: v.any(),                      // tracker-specific settings JSON
    visibility: v.optional(v.any()),
    archivedAt: v.optional(v.number()),
  })
    .index("by_user", ["userId"])
    .index("by_user_enabled", ["userId", "enabled"])
    .index("by_user_lastEvent", ["userId", "lastEventAt"])
    .index("by_user_catalog", ["userId", "catalogKey"]),

  trackerEvents: defineTable({
    userId: v.id("users"),
    trackerId: v.id("userTrackers"),
    trackerType: v.string(),              // denormalized from catalogKey for query efficiency
    occurredAt: v.number(),               // unix ms
    dayKey: v.string(),                   // YYYY-MM-DD
    weekKey: v.optional(v.string()),
    monthKey: v.optional(v.string()),
    data: v.any(),                        // flexible event payload
    source: v.optional(v.string()),       // manual, import, automation
    tags: v.optional(v.array(v.string())),
    deletedAt: v.optional(v.number()),    // soft delete timestamp
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_user_day", ["userId", "dayKey"])
    .index("by_tracker_time", ["trackerId", "occurredAt"])
    .index("by_user_tracker_day", ["userId", "trackerId", "dayKey"])
    .index("by_user_tracker_time", ["userId", "trackerId", "occurredAt"])
    .index("by_user_tracker_month", ["userId", "trackerId", "monthKey"]),

  trackerItems: defineTable({
    userId: v.id("users"),
    trackerId: v.id("userTrackers"),
    trackerType: v.string(),              // denormalized from catalogKey for query efficiency
    name: v.string(),
    status: v.string(),                   // active, archived, depleted, etc.
    attributes: v.any(),                  // flexible item payload
    tags: v.optional(v.array(v.string())),
    archivedAt: v.optional(v.number()),   // lifecycle archive timestamp
    deletedAt: v.optional(v.number()),    // soft delete timestamp
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_user_tracker", ["userId", "trackerId"])
    .index("by_user_name", ["userId", "name"])
    .index("by_user_tracker_status", ["userId", "trackerId", "status"]),

  trackerGoals: defineTable({
    userId: v.id("users"),
    trackerId: v.id("userTrackers"),
    title: v.string(),
    metricKey: v.string(),
    targetType: v.union(
      v.literal("at_least"),
      v.literal("at_most"),
      v.literal("exact"),
      v.literal("change_by")
    ),
    targetValue: v.number(),
    period: v.union(
      v.literal("daily"),
      v.literal("weekly"),
      v.literal("monthly"),
      v.literal("custom")
    ),
    startDayKey: v.string(),
    endDayKey: v.optional(v.string()),
    config: v.optional(v.any()),
    active: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_user_tracker", ["userId", "trackerId"])
    .index("by_user_active", ["userId", "active"]),

  dashboardLayouts: defineTable({
    userId: v.id("users"),
    name: v.string(),
    isDefault: v.boolean(),
    sortOrder: v.number(),
    filters: v.optional(v.any()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_user_default", ["userId", "isDefault"]),

  dashboardModules: defineTable({
    userId: v.id("users"),
    layoutId: v.id("dashboardLayouts"),
    trackerId: v.optional(v.id("userTrackers")),
    type: v.string(),                     // chart, summary, reminders, alerts, list
    title: v.string(),
    dataSource: v.union(v.literal("events"), v.literal("items"), v.literal("mixed")),
    config: v.any(),
    position: v.object({
      row: v.number(),
      col: v.number(),
      w: v.number(),
      h: v.number(),
    }),
    visible: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_user_layout", ["userId", "layoutId"])
    .index("by_user_tracker", ["userId", "trackerId"]),
});
```

Notes:
- trackerType replaces trackerKey as the denormalized type discriminator.
- trackerEvents.data and trackerItems.attributes remain flexible JSON to avoid schema churn.
- dayKey remains canonical for date filtering and aligns with current app patterns.
- trackerEvents and trackerItems use soft delete via deletedAt (queries exclude deleted rows by default).
- trackerItems use archivedAt for lifecycle management (default active views exclude archived rows).
- userTrackers.lastEventAt is maintained from event writes to support activity-sorted dashboards.

## 4) Index Strategy (SaaS Scale)

Primary read paths and indexes:
- Enabled tracker list: userTrackers.by_user_enabled.
- Recently active trackers: userTrackers.by_user_lastEvent.
- Event timeline for tracker detail: trackerEvents.by_user_tracker_time.
- Daily event feeds: trackerEvents.by_user_day.
- Goal evaluation by period: trackerEvents.by_user_tracker_day and trackerEvents.by_user_tracker_month.
- Persistent item lists: trackerItems.by_user_tracker.
- Item lookup by name: trackerItems.by_user_name.
- Status-filtered items (active/depleted/archived): trackerItems.by_user_tracker_status.
- Dashboard render plan: dashboardModules.by_user_layout, then batch module reads against events/items.

Rules:
- Every query starts with userId and then narrows by tracker/date/status.
- Avoid full scans and avoid client-side filtering over broad datasets.
- Do not subscribe per card/item; subscribe by module/range and distribute client-side.
- Paginate long event history with cursor-based windows.
- Default event queries include only `deletedAt == undefined`.
- Default item queries include only `deletedAt == undefined && archivedAt == undefined`.
- Historical/audit queries must opt in to include soft-deleted and/or archived records.

## 5) TypeScript Domain Types

```ts
export type TrackerType =
  | "weight"
  | "medication"
  | "workout"
  | "measurement"
  | "pantry"
  | "fridge"
  | "groceries"
  | "habit"
  | "supplement"
  | "pet"
  | "household"
  | "vehicle"
  | "custom";

export type Json =
  | null
  | boolean
  | number
  | string
  | Json[]
  | { [key: string]: Json };

export type TrackerConfigMap = {
  weight: { unit: "kg" | "lb"; trendWindowDays: number };
  medication: { reminderEnabled: boolean; defaultDoseUnit?: string };
  workout: { showVolume: boolean; trackSidesDefault: boolean };
  pantry: { lowStockThreshold: number; expirationAlerts: boolean };
  habit: { targetPerWeek: number };
  custom: Record<string, Json>;
};

export type EventDataMap = {
  weight: { value: number; note?: string };
  medication: {
    medication: string;
    dose: number;
    doseUnit?: string;
    sideEffects?: string;
    notes?: string;
  };
  workout: { sessionId?: string; notes?: string; volume?: number };
  habit: { completed: boolean; value?: number; notes?: string };
  supplement: { name: string; amount?: number; notes?: string };
  custom: Record<string, Json>;
};

export type ItemDataMap = {
  pantry: {
    quantity: number;
    location?: string;
    expiration?: string;
    sku?: string;
  };
  fridge: {
    quantity: number;
    expiration?: string;
    location?: string;
  };
  pet: {
    species?: string;
    breed?: string;
    birthDate?: string;
    notes?: string;
  };
  household: {
    category?: string;
    purchaseDate?: string;
    warrantyUntil?: string;
    value?: number;
  };
  vehicle: {
    plate?: string;
    odometer?: number;
    nextServiceDayKey?: string;
  };
  supplement: {
    quantity?: number;
    unit?: string;
    expiration?: string;
  };
  medication: {
    activeIngredient?: string;
    defaultDose?: number;
    doseUnit?: string;
    stock?: number;
  };
  custom: Record<string, Json>;
};

export type UserTracker<T extends TrackerType = TrackerType> = {
  _id: string;
  userId: string;
  catalogKey: T;
  name: string;
  icon: string;
  enabled: boolean;
  lastEventAt?: number;
  config: TrackerConfigMap[T] | Record<string, Json>;
};

export type TrackerEvent<T extends TrackerType = TrackerType> = {
  _id: string;
  userId: string;
  trackerId: string;
  trackerType: T;
  occurredAt: number;
  dayKey: string;
  weekKey?: string;
  monthKey?: string;
  data: EventDataMap[T] | Record<string, Json>;
  source?: string;
  tags?: string[];
  deletedAt?: number;
  createdAt: number;
  updatedAt: number;
};

export type TrackerItem<T extends TrackerType = TrackerType> = {
  _id: string;
  userId: string;
  trackerId: string;
  trackerType: T;
  name: string;
  status: string;
  attributes: ItemDataMap[T] | Record<string, Json>;
  tags?: string[];
  archivedAt?: number;
  deletedAt?: number;
  createdAt: number;
  updatedAt: number;
};
```

## 6) Convex API Structure

Suggested file layout:
- convex/trackers.ts
- convex/trackerEvents.ts
- convex/trackerItems.ts
- convex/trackerGoals.ts
- convex/dashboards.ts
- convex/trackerCatalog.ts (optional if catalog is server-managed)

### 6.1 trackers.ts
Queries:
- listEnabled(): userTrackers ordered by sortOrder.
- listAllForUser(): enabled + archived for settings screen.
- getTracker(trackerId): ownership-checked detail.

Mutations:
- enableTracker(catalogKey, overrides?).
- updateTracker(trackerId, patch: { name?, icon?, config?, enabled? }).
- reorderTrackers(items: [{ trackerId, sortOrder }]).
- archiveTracker(trackerId).

### 6.2 trackerEvents.ts
Queries:
- listEventsForTracker({ trackerId, startAt, endAt, cursor?, includeDeleted? }).
- listEventsForDay({ dayKey, trackerIds?, includeDeleted? }).
- getLatestEvent({ trackerId }).
- getEventStats({ trackerId, metricKey, period }).

Mutations:
- createEvent({ trackerId, occurredAt, data, tags?, source? }).
  - side effect: patch userTrackers.lastEventAt = occurredAt
- patchEvent({ eventId, data }).
- deleteEvent({ eventId }) -> soft delete by setting deletedAt.
- bulkUpsertEvents({ trackerId, events[] }) for imports.

### 6.3 trackerItems.ts
Queries:
- listItemsForTracker({ trackerId, status?, cursor?, includeArchived?, includeDeleted? }).
- searchItemsByName({ query, trackerId? }).
- listItemsExpiringSoon({ trackerId, untilDayKey }).

Mutations:
- createItem({ trackerId, name, status, attributes, tags? }).
- updateItem({ itemId, patch }).
- deleteItem({ itemId }) -> soft delete by setting deletedAt.
- archiveItem({ itemId }) -> set archivedAt.
- restoreItem({ itemId }) -> set archivedAt = undefined.
- setItemStatus({ itemId, status }).

### 6.4 trackerGoals.ts
Queries:
- listGoals({ trackerId? }).
- getGoalProgress({ goalId, range? }).

Mutations:
- createGoal(...)
- updateGoal(...)
- archiveGoal(goalId)

### 6.5 dashboards.ts
Queries:
- listLayouts()
- getDashboard({ layoutId, dayKey or range })

Mutations:
- createLayout(name)
- saveLayoutModules(layoutId, modules[])
- updateModule(moduleId, patch)
- deleteModule(moduleId)

Dashboard modules must support both sources:
- events modules (charts, streaks, daily summaries)
- items modules (inventory, pet list, assets, stock alerts)
- mixed modules (example: medication adherence events + medication stock items)

Default data contracts for module loaders:
- Event-backed modules query only non-deleted events unless explicitly in historical mode.
- Item-backed modules query only active items (`deletedAt` and `archivedAt` absent) unless historical mode is requested.

### 6.6 Default Filtering and Lifecycle Semantics

Default query filters:
- Events:
  - `deletedAt == undefined`
- Items:
  - `deletedAt == undefined`
  - `archivedAt == undefined`

Historical/audit query mode:
- Can include soft-deleted and/or archived rows only when an explicit flag is passed (`includeDeleted`, `includeArchived`, or equivalent).

Mutation behavior:
- `createEvent`:
  - inserts event with `deletedAt` unset
  - patches `userTrackers.lastEventAt = occurredAt`
- `deleteEvent`:
  - patches `deletedAt = Date.now()`
- `deleteItem`:
  - patches `deletedAt = Date.now()`
- `archiveItem`:
  - patches `archivedAt = Date.now()`
- `restoreItem`:
  - patches `archivedAt = undefined`

## 7) Ownership and Authorization Pattern

For every mutation touching tracker-bound resources:
1. requireAuth(ctx)
2. load parent tracker (or module -> layout -> user)
3. enforce tracker.userId === userId
4. proceed

No mutation should trust client userId or trackerType blindly.

Soft delete / archive behavior:
- `deleteEvent` patches `deletedAt` (never hard deletes by default).
- `deleteItem` patches `deletedAt`.
- `archiveItem` patches `archivedAt`.
- `restoreItem` unsets `archivedAt`.

## 8) UI Component Architecture

Reusable blocks (kept):
- TrackerCard: summary tile for one enabled tracker.
- TrackerDashboard: renders dashboard layout and fetches module datasets.
- EntryForm: dynamic event form from entrySchema.
- EntryList: generic paginated timeline list for events.
- ChartWidget: metric chart with tracker-agnostic props.
- GoalWidget: goal progress + status.

Additional reusable blocks for persistent entities:
- ItemForm: dynamic item form from itemSchema.
- ItemList: filterable/paginable list of TrackerItem records.
- InventoryWidget: status and expiration-focused item module.

Suggested component contracts:

```ts
type EntryFormProps = {
  tracker: UserTracker;
  schema: FieldSchema[];
  initialData?: Record<string, Json>;
  onSubmit: (data: Record<string, Json>, occurredAt: number) => Promise<void>;
};

type ItemFormProps = {
  tracker: UserTracker;
  schema: FieldSchema[];
  initialAttributes?: Record<string, Json>;
  onSubmit: (payload: { name: string; status: string; attributes: Record<string, Json> }) => Promise<void>;
};

type ChartWidgetProps = {
  title: string;
  metricKey: string;
  points: Array<{ x: string; y: number }>;
  unit?: string;
};

type GoalWidgetProps = {
  goal: {
    title: string;
    targetType: "at_least" | "at_most" | "exact" | "change_by";
    targetValue: number;
  };
  progress: { current: number; percentage: number; status: "on_track" | "off_track" | "done" };
};
```

UI layering:
- app/index.tsx: shell and tab routing (can grow into Home/Trackers/Settings tabs).
- app/trackers/[trackerId].tsx: generic tracker detail screen that can render events and/or items.
- app/dashboard/index.tsx: module-based dashboard renderer with dataSource support.
- app/components/tracker/*: reusable tracker widgets and cards.

## 9) Example Tracker Configurations

Weight tracker (event-only):
- trackerType: weight
- config: { unit: "kg", trendWindowDays: 30 }
- event data: { value: 82.4, note: "after workout" }

Medication tracker (events + items):
- trackerType: medication
- config: { reminderEnabled: true, defaultDoseUnit: "mg" }
- event data: { medication: "Ibuprofen", dose: 400, doseUnit: "mg", sideEffects: "none" }
- item attributes: { activeIngredient: "ibuprofen", stock: 24, doseUnit: "mg" }

Pantry tracker (item-heavy + optional events):
- trackerType: pantry
- config: { lowStockThreshold: 2, expirationAlerts: true }
- item attributes: { quantity: 1, location: "Pantry", expiration: "2026-06-01" }
- optional event data: { action: "consumed", item: "Rice", quantity: 1 }

Habit tracker (event-only):
- trackerType: habit
- config: { targetPerWeek: 5 }
- event data: { completed: true, value: 1, notes: "Morning walk" }

Pet tracker (item + events):
- trackerType: pet
- item attributes: { species: "dog", breed: "mixed", birthDate: "2020-04-01" }
- event data: { action: "vaccine", vaccine: "Rabies", notes: "annual" }

## 10) Add New Tracker in <1 Hour

1. Add catalog definition (trackerType key, icon, entrySchema and optional itemSchema, defaults).
2. Add optional TypeScript map entries for stronger typing.
3. Reuse generic events/items queries and mutations (no new core table).
4. Register schema renderer field types in EntryForm/ItemForm.
5. Add optional dashboard defaults with correct dataSource.

No Convex core schema rewrite required.

## 11) Migration Path from Current Workout Model

Phase 1:
- Keep current workout tables and UX untouched.
- Introduce generic tracker tables in parallel.
- Keep existing trackerEntries consumers functional behind compatibility adapters if needed.

Phase 2:
- Create trackerEvents and trackerItems modules.
- Replace new feature work from trackerEntries to trackerEvents/trackerItems.
- Start dual-writing selected domains where migration safety is needed.

Phase 3:
- Move non-workout domains (weight, meds, inventory, habits) directly to the split model.
- Keep workout set-level logging specialized until generic tracker UX matures.

Phase 4:
- Retire trackerEntries references from documentation and new APIs after migration completion.

This de-risks the transition while enabling immediate expansion.

## 12) Performance Checklist

- Always include userId in index-leading fields for tenant isolation.
- Use date-bounded queries with cursor pagination for long histories.
- Keep dashboard queries batched by module and tracker range.
- Prefer denormalized read helpers over expensive join-like fanout.
- Add aggregate/materialized views only when measured bottlenecks appear.
- For items at scale, fetch by status/index first, then apply lightweight in-memory transforms per page.
