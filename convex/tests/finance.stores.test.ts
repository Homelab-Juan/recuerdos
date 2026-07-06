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

async function setup(
  t: ReturnType<typeof convexTest>,
): Promise<{
  userId: Id<"users">;
}> {
  const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
  return { userId };
}


describe("finance/stores CRUD", () => {
  it("creates a personal store and lists it", async () => {
    const t = convexTest({ schema, modules });
    const { userId } = await setup(t);
    const asUser = t.withIdentity({ subject: userId });

    const result = await asUser.mutation(api.finance.stores.createStore, {
      name: "Mercadona",
    });

    expect(result.id).toBeDefined();

    const stores = await asUser.query(api.finance.stores.listStores, {
      scope: "personal",
    });
    expect(stores).toHaveLength(1);
    expect(stores[0]).toMatchObject({
      id: result.id,
      name: "Mercadona",
      userId,
    });
  });

  it("renames a store", async () => {
    const t = convexTest({ schema, modules });
    const { userId } = await setup(t);
    const asUser = t.withIdentity({ subject: userId });

    const created = await asUser.mutation(api.finance.stores.createStore, {
      name: "Mercadona",
    });

    await asUser.mutation(api.finance.stores.updateStore, {
      storeId: created.id,
      name: "Mercadona Centro",
    });

    const stores = await asUser.query(api.finance.stores.listStores, {
      scope: "personal",
    });
    expect(stores[0]?.name).toBe("Mercadona Centro");
  });

  it("soft-deletes a store", async () => {
    const t = convexTest({ schema, modules });
    const { userId } = await setup(t);
    const asUser = t.withIdentity({ subject: userId });

    const created = await asUser.mutation(api.finance.stores.createStore, {
      name: "Carrefour",
    });

    await asUser.mutation(api.finance.stores.deleteStore, {
      storeId: created.id,
    });

    const stores = await asUser.query(api.finance.stores.listStores, {
      scope: "personal",
    });
    expect(stores).toHaveLength(0);
  });

  it("rejects an empty store name", async () => {
    const t = convexTest({ schema, modules });
    const { userId } = await setup(t);
    const asUser = t.withIdentity({ subject: userId });

    await expect(
      asUser.mutation(api.finance.stores.createStore, { name: "  " }),
    ).rejects.toThrow(/finance_name_required/);
  });

  it("rejects an update from a non-owner", async () => {
    const t = convexTest({ schema, modules });
    const { userId } = await setup(t);
    const otherUserId = await t.run((ctx) => ctx.db.insert("users", {}));
    const asUser = t.withIdentity({ subject: userId });
    const asOther = t.withIdentity({ subject: otherUserId });

    const created = await asUser.mutation(api.finance.stores.createStore, {
      name: "Lidl",
    });

    await expect(
      asOther.mutation(api.finance.stores.updateStore, {
        storeId: created.id,
        name: "Hijacked",
      }),
    ).rejects.toThrow(/not_found/);

    const stores = await asUser.query(api.finance.stores.listStores, {
      scope: "personal",
    });
    expect(stores[0]?.name).toBe("Lidl");
  });
});
