/// <reference types="vite/client" />
import { convexTest } from "convex-test"
import { describe, expect, it } from "vitest"
import { api } from "../_generated/api"
import type { Id } from "../_generated/dataModel"
import schema from "../schema"

const modules = import.meta.glob(["../**/*.ts", "!../**/*.test.ts", "!../tests/**/*.ts"])

describe("wealth allocation sync foreign keys", () => {
  it("remaps transaction, goal, asset, and nested group UUIDs", async () => {
    const t = convexTest({ schema, modules })
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {})) as Id<"users">
    const now = Date.now()
    const ids = { group: crypto.randomUUID(), asset: crypto.randomUUID(), goal: crypto.randomUUID(), account: crypto.randomUUID(), tx: crypto.randomUUID(), allocation: crypto.randomUUID() }
    const result = await t.withIdentity({ subject: userId }).mutation(api.sync.index.applyChanges, { changes: [
      { tableName: "finance_investment_groups", recordId: ids.group, operation: "insert", payload: { userId, name: "Funds", isActive: true, createdAt: now, updatedAt: now }, clientId: "", clientTimestamp: now },
      { tableName: "finance_investment_assets", recordId: ids.asset, operation: "insert", payload: { userId, name: "World ETF", assetType: "etf", parentGroupId: ids.group, isActive: true, createdAt: now, updatedAt: now }, clientId: "", clientTimestamp: now },
      { tableName: "finance_goals", recordId: ids.goal, operation: "insert", payload: { userId, name: "Reserve", pillar: "savings", targetAmount: 1000, startDayKey: "2026-01-01", isActive: true, createdAt: now, updatedAt: now }, clientId: "", clientTimestamp: now },
      { tableName: "finance_accounts", recordId: ids.account, operation: "insert", payload: { userId, name: "Checking", type: "checking", currency: "EUR", initialBalance: 0, currentBalance: 0, createdAt: now, updatedAt: now }, clientId: "", clientTimestamp: now },
      { tableName: "finance_transactions", recordId: ids.tx, operation: "insert", payload: { userId, accountId: ids.account, amount: 100, kind: "income", dayKey: "2026-08-01", occurredAt: now, createdAt: now, updatedAt: now }, clientId: "", clientTimestamp: now },
      { tableName: "finance_wealth_allocations", recordId: ids.allocation, operation: "insert", payload: { userId, transactionId: ids.tx, pillar: "investment", purpose: "asset", amount: 100, goalId: ids.goal, assetId: ids.asset, order: 0, createdAt: now, updatedAt: now }, clientId: "", clientTimestamp: now },
    ] })
    expect(result.rejected).toEqual([])
    const allocation = await t.run(async (ctx) => ctx.db.get("finance_wealth_allocations", result.insertIdMap[ids.allocation] as Id<"finance_wealth_allocations">))
    expect(allocation?.transactionId).toBe(result.insertIdMap[ids.tx])
    expect(allocation?.goalId).toBe(result.insertIdMap[ids.goal])
    expect(allocation?.assetId).toBe(result.insertIdMap[ids.asset])
    const asset = await t.run(async (ctx) => ctx.db.get("finance_investment_assets", result.insertIdMap[ids.asset] as Id<"finance_investment_assets">))
    expect(asset?.parentGroupId).toBe(result.insertIdMap[ids.group])
  })
})
