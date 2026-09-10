import { integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const healthTrackers = sqliteTable("health_trackers", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  type: text("type").notNull(),
  name: text("name").notNull(),
  enabled: integer("enabled", { mode: "boolean" }).notNull(),
  sortOrder: integer("sort_order").notNull(),
  config: text("config", { mode: "json" }),
  lastEventAt: integer("last_event_at"),
  archivedAt: integer("archived_at"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
  syncedAt: integer("synced_at"),
  convexId: text("convex_id"),
}, (table) => [
  // One tracker per (user, type): enforced locally with a unique index and
  // via lookup-before-insert in `applyChanges` server-side (Convex has no
  // declarative uniqueness). Setup find-then-create re-reads on conflict.
  uniqueIndex("health_trackers_user_type").on(table.userId, table.type),
]);

export const healthEvents = sqliteTable("health_events", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  trackerId: text("tracker_id").notNull(),
  trackerType: text("tracker_type").notNull(),
  occurredAt: integer("occurred_at").notNull(),
  dayKey: text("day_key").notNull(),
  parentEventId: text("parent_event_id"),
  cycleDay: integer("cycle_day"),
  cycleLength: integer("cycle_length"),
  data: text("data", { mode: "json" }).notNull(),
  source: text("source"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
  syncedAt: integer("synced_at"),
  convexId: text("convex_id"),
});

export const healthTrackerItems = sqliteTable("health_tracker_items", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  trackerId: text("tracker_id").notNull(),
  trackerType: text("tracker_type").notNull(),
  parentId: text("parent_id"),
  name: text("name").notNull(),
  status: text("status").notNull(),
  attributes: text("attributes", { mode: "json" }),
  tags: text("tags", { mode: "json" }),
  archivedAt: integer("archived_at"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
  syncedAt: integer("synced_at"),
  convexId: text("convex_id"),
});
