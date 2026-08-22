import { sqliteTable, integer, text, index } from "drizzle-orm/sqlite-core";

export const syncQueue = sqliteTable("sync_queue", {
  id: text("id").primaryKey(),
  clientId: text("client_id").notNull(),
  operation: text("operation").notNull(),
  tableName: text("table_name").notNull(),
  recordId: text("record_id").notNull(),
  payload: text("payload").notNull(),
  clientTimestamp: integer("client_timestamp").notNull(),
  serverTimestamp: integer("server_timestamp"),
  status: text("status").notNull().default("pending"),
  retryCount: integer("retry_count").notNull().default(0),
  lastError: text("last_error"),
  createdAt: integer("created_at").notNull(),
});

export const syncMeta = sqliteTable("sync_meta", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

export const syncLogs = sqliteTable(
  "sync_logs",
  {
    id: text("id").primaryKey(),
    cycleId: text("cycle_id").notNull(),
    ts: integer("ts").notNull(),
    level: text("level").notNull(),
    event: text("event").notNull(),
    trigger: text("trigger"),
    tableName: text("table_name"),
    recordId: text("record_id"),
    data: text("data"),
    clientId: text("client_id").notNull(),
    appVersion: text("app_version"),
  },
  (table) => ({
    byTs: index("sync_logs_ts_idx").on(table.ts),
    byCycleId: index("sync_logs_cycle_id_idx").on(table.cycleId),
    byLevelTs: index("sync_logs_level_ts_idx").on(table.level, table.ts),
  }),
);

// Persistent client-UUID → Convex `_id` mapping (Strategy 16-A). Written by
// the SyncEngine push write-back for every accepted insert — all tables,
// text-PK and convexId-keyed alike — so a child row enqueued in a later push
// batch can resolve its parent FK to the real Convex `_id` even when the
// parent's local `id`/`convex_id` no longer carries the client UUID.
export const syncIdMap = sqliteTable(
  "sync_id_map",
  {
    clientUuid: text("client_uuid").primaryKey(),
    convexId: text("convex_id").notNull(),
    tableName: text("table_name").notNull(),
    syncedAt: integer("synced_at").notNull(),
  },
  (table) => ({
    byTableClient: index("sync_id_map_table_client_idx").on(
      table.tableName,
      table.clientUuid,
    ),
  }),
);
