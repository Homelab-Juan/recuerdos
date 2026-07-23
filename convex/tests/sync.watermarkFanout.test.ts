/// <reference types="vite/client" />

import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";

const modules = import.meta.glob([
  "../**/*.ts",
  "!../**/*.test.ts",
  "!../tests/**/*.ts",
]);

describe("watermark fan-out", () => {
  it("only surfaces owner watermarks for active grants", async () => {
    const t = convexTest({ schema, modules });
    const userA = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const userB = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const userC = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const now = Date.now();

    const accountId = await t.run(async (ctx) =>
      ctx.db.insert("finance_accounts", {
        userId: userA,
        name: "Shared",
        type: "checking",
        currency: "EUR",
        initialBalance: 0,
        currentBalance: 0,
        createdAt: now,
        updatedAt: now,
      })
    );

    // B's initial watch has no owner watermarks.
    const initialB = await t
      .withIdentity({ subject: userB })
      .query(api.sync.watermark.watch, {});
    expect(initialB.ts).toBe(0);
    expect(Object.keys(initialB.ownerTs)).toEqual([String(userB)]);

    // A grants access to C (not B). B should still see no owner watermarks.
    await t.run(async (ctx) =>
      ctx.db.insert("share_grants", {
        ownerId: userA,
        granteeId: userC,
        domain: "finance",
        resourceType: "account",
        resourceId: String(accountId),
        createdAt: now,
      })
    );

    const afterGrantToC = await t
      .withIdentity({ subject: userB })
      .query(api.sync.watermark.watch, {});
    expect(Object.keys(afterGrantToC.ownerTs)).toEqual([String(userB)]);

    // A writes a transaction. B should still not see A's watermark.
    await t.run(async (ctx) =>
      ctx.db.insert("finance_transactions", {
        userId: userA,
        accountId,
        amount: 10,
        kind: "expense",
        occurredAt: now,
        dayKey: "2026-07-01",
        createdAt: now,
        updatedAt: now,
      })
    );

    const afterTx = await t
      .withIdentity({ subject: userB })
      .query(api.sync.watermark.watch, {});
    expect(Object.keys(afterTx.ownerTs)).toEqual([String(userB)]);

    // A grants access to B. B's watch should now include A's watermark.
    await t.run(async (ctx) => {
      ctx.db.insert("share_grants", {
        ownerId: userA,
        granteeId: userB,
        domain: "finance",
        resourceType: "account",
        resourceId: String(accountId),
        createdAt: now,
      });
    });

    // Manually bump A's watermark to simulate the owner-side bump that
    // createShareGrant performs. The grant row itself already causes B's
    // watch to re-fire; the watermark bump is what lets B detect future
    // changes from A.
    await t.run(async (ctx) => {
      const { bumpWatermark } = await import("../sync/watermark");
      await bumpWatermark(ctx, userA);
    });

    const afterGrantToB = await t
      .withIdentity({ subject: userB })
      .query(api.sync.watermark.watch, {});
    expect(Object.keys(afterGrantToB.ownerTs).sort()).toEqual(
      [String(userA), String(userB)].sort(),
    );
    expect(afterGrantToB.ownerTs[String(userA)]).toBeGreaterThan(0);

    // A writes another transaction and bumps their watermark. B should now
    // see A's watermark advance.
    const beforeOwnerTs = afterGrantToB.ownerTs[String(userA)];
    await t.run(async (ctx) => {
      ctx.db.insert("finance_transactions", {
        userId: userA,
        accountId,
        amount: 20,
        kind: "expense",
        occurredAt: now,
        dayKey: "2026-07-02",
        createdAt: now,
        updatedAt: now,
      });
      const { bumpWatermark } = await import("../sync/watermark");
      await bumpWatermark(ctx, userA);
    });

    const afterOwnerTx = await t
      .withIdentity({ subject: userB })
      .query(api.sync.watermark.watch, {});
    expect(afterOwnerTx.ownerTs[String(userA)]).toBeGreaterThan(beforeOwnerTs);
  });
});
