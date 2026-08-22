import { Platform } from 'react-native'
import { getExpoSqliteNative } from './drivers/expo-sqlite'

let dbInitialized = false

export async function initializeDatabase(): Promise<void> {
  if (dbInitialized) return

  // On web, the wa-sqlite driver handles everything — skip here.
  if (Platform.OS === 'web') return

  const sqlite = getExpoSqliteNative()
  sqlite.execSync('PRAGMA journal_mode = WAL;')

  // Migration: sync_queue.id changed from INTEGER to TEXT to match Drizzle
  // schema. Drop old table — items are transient and will be re-queued.
  sqlite.execSync('DROP TABLE IF EXISTS "sync_queue"')

  sqlite.execSync(`CREATE TABLE IF NOT EXISTS "finance_account_balances" (
	"account_id" text PRIMARY KEY NOT NULL,
	"movement" real DEFAULT 0 NOT NULL,
	"updated_at" integer NOT NULL
)`)

  sqlite.execSync(`CREATE TABLE IF NOT EXISTS "finance_accounts" (
	"id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"currency" text NOT NULL,
	"initial_balance" real NOT NULL,
	"current_balance" real NOT NULL,
	"is_deleted" integer NOT NULL,
	"created_at" integer NOT NULL,
	"updated_at" integer NOT NULL,
	"parent_account_id" text,
	"credit_limit" real,
	"payment_day" integer,
	"reset_day" integer,
	"installment_months" integer,
	"interest_rate" real,
	"closing_time" text,
	"timezone" text,
	"synced_at" integer,
	"convex_id" text
)`)

  sqlite.execSync(`CREATE TABLE IF NOT EXISTS "finance_categories" (
	"id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"parent_ids" text,
	"parent_id" text,
	"color" text,
	"icon" text,
	"monthly_budget" real,
	"is_system" integer,
	"is_deleted" integer NOT NULL,
	"created_at" integer NOT NULL,
	"updated_at" integer NOT NULL,
	"synced_at" integer,
	"convex_id" text
)`)

  sqlite.execSync(`CREATE TABLE IF NOT EXISTS "finance_loans" (
	"id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"start_date" text NOT NULL,
	"term_months" integer NOT NULL,
	"payment_day" integer NOT NULL,
	"rate_type" text NOT NULL,
	"initial_rate" real NOT NULL,
	"current_installment" real NOT NULL,
	"first_installment" real NOT NULL,
	"first_installment_day_key" text NOT NULL,
  "remaining_principal" real NOT NULL,
  "is_deleted" integer NOT NULL,
  "first_installment_consumed_at" integer,
  "created_at" integer NOT NULL,
  "updated_at" integer NOT NULL,
  "synced_at" integer,
  "convex_id" text
)`)

  sqlite.execSync(`CREATE TABLE IF NOT EXISTS "finance_loan_balance_adjustments" (
    "id" text PRIMARY KEY NOT NULL,
    "user_id" text NOT NULL,
    "loan_id" text NOT NULL,
    "day_key" text NOT NULL,
    "bank_balance" real NOT NULL,
    "reason" text,
    "created_at" integer NOT NULL,
    "updated_at" integer NOT NULL,
    "synced_at" integer,
    "convex_id" text
  )`)

  sqlite.execSync(`CREATE TABLE IF NOT EXISTS "finance_monthly_summaries" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"month_key" text NOT NULL,
	"income" real DEFAULT 0 NOT NULL,
	"expense" real DEFAULT 0 NOT NULL,
	"credit_expense" real DEFAULT 0 NOT NULL,
	"net_balance" real DEFAULT 0 NOT NULL,
	"updated_at" integer NOT NULL
)`)

  sqlite.execSync(`CREATE TABLE IF NOT EXISTS "finance_recurring" (
	"id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	"user_id" text NOT NULL,
	"account_id" text NOT NULL,
	"category_id" text NOT NULL,
	"name" text NOT NULL,
	"amount" real NOT NULL,
	"kind" text NOT NULL,
	"frequency" text NOT NULL,
	"day_of_month" integer NOT NULL,
	"hour" integer NOT NULL,
	"is_active" integer NOT NULL,
	"is_deleted" integer NOT NULL,
	"created_at" integer NOT NULL,
	"updated_at" integer NOT NULL,
	"synced_at" integer,
	"convex_id" text
)`)

  sqlite.execSync(`CREATE TABLE IF NOT EXISTS "finance_stores" (
	"id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"is_deleted" integer NOT NULL,
	"created_at" integer NOT NULL,
	"updated_at" integer NOT NULL,
	"synced_at" integer,
	"convex_id" text
)`)

  sqlite.execSync(`CREATE TABLE IF NOT EXISTS "finance_transactions" (
	"id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	"user_id" text NOT NULL,
	"account_id" text NOT NULL,
	"name" text,
	"amount" real NOT NULL,
	"category_id" text,
	"kind" text NOT NULL,
	"to_account_id" text,
	"loan_id" text,
	"loan_amortization_event_id" text,
	"saving_id" text,
	"recurring_id" text,
	"store_id" text,
	"split_group_id" text,
	"split_status" text,
	"pillar" text,
	"is_split" integer,
	"goal_allocations" text,
	"external_ref" text,
	"participants" text,
	"tags" text,
	"receipt_path" text,
	"occurred_at" integer NOT NULL,
	"day_key" text NOT NULL,
	"transaction_time" text,
	"source" text,
	"deleted_at" integer,
	"created_at" integer NOT NULL,
	"updated_at" integer NOT NULL,
	"exclude_from_budget" integer,
	"credit_card_payment_credit_account_id" text,
	"cycle_attribution_status" text,
	"synced_at" integer,
	"convex_id" text
)`)

  sqlite.execSync(`CREATE TABLE IF NOT EXISTS "finance_split_items" (
	"id" text PRIMARY KEY NOT NULL,
	"convex_id" text,
	"user_id" text NOT NULL,
	"transaction_id" text NOT NULL,
	"order" integer NOT NULL,
	"amount" real NOT NULL,
	"category_id" text,
	"saving_id" text,
	"note" text,
	"created_at" integer NOT NULL,
	"updated_at" integer NOT NULL,
	"synced_at" integer
  )`)

  sqlite.execSync(`CREATE TABLE IF NOT EXISTS "finance_wealth_allocations" (
    "id" text PRIMARY KEY NOT NULL,
    "user_id" text NOT NULL,
    "transaction_id" text NOT NULL,
    "pillar" text NOT NULL,
    "purpose" text NOT NULL,
    "amount" real NOT NULL,
    "goal_id" text,
    "asset_id" text,
    "order" integer NOT NULL,
    "created_at" integer NOT NULL,
    "updated_at" integer NOT NULL,
    "synced_at" integer,
    "convex_id" text
  )`)

  sqlite.execSync(`CREATE TABLE IF NOT EXISTS "finance_investment_groups" (
    "id" text PRIMARY KEY NOT NULL,
    "user_id" text NOT NULL,
    "name" text NOT NULL,
    "parent_group_id" text,
    "is_active" integer NOT NULL,
    "created_at" integer NOT NULL,
    "updated_at" integer NOT NULL,
    "synced_at" integer,
    "convex_id" text
  )`)

  sqlite.execSync(`CREATE TABLE IF NOT EXISTS "finance_investment_assets" (
    "id" text PRIMARY KEY NOT NULL,
    "user_id" text NOT NULL,
    "name" text NOT NULL,
    "asset_type" text NOT NULL,
    "symbol" text,
    "provider" text,
    "parent_group_id" text,
    "is_active" integer NOT NULL,
    "created_at" integer NOT NULL,
    "updated_at" integer NOT NULL,
    "synced_at" integer,
    "convex_id" text
  )`)

  // Transfer categories are legacy presentation data. This is idempotent and
  // leaves the ledger, balances, and all non-transfer categories untouched.
  sqlite.execSync('UPDATE "finance_transactions" SET "category_id" = NULL WHERE "kind" = \'transfer\' AND "category_id" IS NOT NULL')

  sqlite.execSync(`CREATE TABLE IF NOT EXISTS "sync_meta" (
	"key" text PRIMARY KEY NOT NULL,
	"value" text NOT NULL
)`)

  sqlite.execSync(`CREATE TABLE IF NOT EXISTS "sync_id_map" (
	"client_uuid" text PRIMARY KEY NOT NULL,
	"convex_id" text NOT NULL,
	"table_name" text NOT NULL,
	"synced_at" integer NOT NULL
)`)
  sqlite.execSync(`CREATE INDEX IF NOT EXISTS "sync_id_map_table_client_idx" ON "sync_id_map" ("table_name","client_uuid")`)

  sqlite.execSync(`CREATE TABLE IF NOT EXISTS "sync_logs" (
	"id" text PRIMARY KEY NOT NULL,
	"cycle_id" text NOT NULL,
	"ts" integer NOT NULL,
	"level" text NOT NULL,
	"event" text NOT NULL,
	"trigger" text,
	"table_name" text,
	"record_id" text,
	"data" text,
	"client_id" text NOT NULL,
	"app_version" text
)`)
  sqlite.execSync(`CREATE INDEX IF NOT EXISTS "sync_logs_ts_idx" ON "sync_logs" ("ts")`)
  sqlite.execSync(`CREATE INDEX IF NOT EXISTS "sync_logs_cycle_id_idx" ON "sync_logs" ("cycle_id")`)
  sqlite.execSync(`CREATE INDEX IF NOT EXISTS "sync_logs_level_ts_idx" ON "sync_logs" ("level","ts")`)

  sqlite.execSync(`CREATE TABLE IF NOT EXISTS "sync_queue" (
	"id" text PRIMARY KEY NOT NULL,
	"client_id" text NOT NULL,
	"operation" text NOT NULL,
	"table_name" text NOT NULL,
	"record_id" text NOT NULL,
	"payload" text,
	"client_timestamp" integer NOT NULL,
	"server_timestamp" integer,
	"status" text DEFAULT 'pending' NOT NULL,
	"retry_count" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"created_at" integer NOT NULL
)`)

  dbInitialized = true
}
