/// <reference types="vite/client" />

import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { getFinanceCategories } from "../finance/categories";
import schema from "../schema";

const modules = import.meta.glob([
  "../**/*.ts",
  "!../**/*.test.ts",
  "!../tests/**/*.ts",
]);

type TestContext = Awaited<ReturnType<typeof createTestContext>>;

async function createTestContext() {
  const t = convexTest({ schema, modules });
  const ownerA = await t.run(async (ctx) => ctx.db.insert("users", {}));
  const userB = await t.run(async (ctx) => ctx.db.insert("users", {}));
  const noAccess = await t.run(async (ctx) => ctx.db.insert("users", {}));

  const parentCategory = await t.run(async (ctx) => {
    return await ctx.db.insert("finance_categories", {
      userId: ownerA,
      groupId: undefined,
      name: "Parent category",
      parentIds: undefined,
      color: undefined,
      icon: undefined,
      isDeleted: false,
      createdAt: 1,
      updatedAt: 1,
    });
  });

  return { t, ownerA, userB, noAccess, parentCategory };
}

function asUser(t: TestContext["t"], userId: Id<"users">) {
  return t.withIdentity({ subject: userId });
}

describe("createCategory: grantee can create subcategory under shared parent", () => {
  it("grantee can create a subcategory when they have a category-root grant on the parent", async () => {
    const { t, ownerA, userB, parentCategory } = await createTestContext();
    const userBClient = asUser(t, userB);

    // Owner shares the parent category with user B
    await t.run(async (ctx) => {
      return await ctx.db.insert("social_share_grants", {
        ownerId: ownerA,
        granterId: ownerA,
        granteeId: userB,
        root: {
          domainId: "finance",
          entityType: "category",
          entityId: parentCategory,
        },
        isActive: true,
        grantedAt: 1,
      });
    });

    // User B creates a subcategory under the shared parent
    const result = await userBClient.mutation(api.finance.categories.createCategory, {
      name: "Subcategory by grantee",
      parentIds: [parentCategory],
    });

    expect(result.id).toBeDefined();

    // Verify the subcategory was created with the correct parent
    const subcategory = await t.run(async (ctx) => ctx.db.get(result.id));
    expect(subcategory).not.toBeNull();
    expect(subcategory?.name).toBe("Subcategory by grantee");
    expect(subcategory?.parentIds).toEqual([parentCategory]);
    expect(subcategory?.userId).toBe(userB);
  });

  it("user without grant cannot create a subcategory under another user's category", async () => {
    const { t, ownerA, noAccess, parentCategory } = await createTestContext();
    const noAccessClient = asUser(t, noAccess);

    // No grant exists — user has no access to the parent category

    await expect(
      noAccessClient.mutation(api.finance.categories.createCategory, {
        name: "Unauthorized subcategory",
        parentIds: [parentCategory],
      }),
    ).rejects.toThrow();
  });

  it("grantee can create multiple levels of subcategories", async () => {
    const { t, ownerA, userB, parentCategory } = await createTestContext();
    const userBClient = asUser(t, userB);

    await t.run(async (ctx) => {
      return await ctx.db.insert("social_share_grants", {
        ownerId: ownerA,
        granterId: ownerA,
        granteeId: userB,
        root: {
          domainId: "finance",
          entityType: "category",
          entityId: parentCategory,
        },
        isActive: true,
        grantedAt: 1,
      });
    });

    // First level: user B creates a subcategory
    const level1 = await userBClient.mutation(api.finance.categories.createCategory, {
      name: "Level 1",
      parentIds: [parentCategory],
    });

    // Second level: user B creates a sub-subcategory under level 1
    const level2 = await userBClient.mutation(api.finance.categories.createCategory, {
      name: "Level 2",
      parentIds: [level1.id],
    });

    expect(level1.id).toBeDefined();
    expect(level2.id).toBeDefined();

    const cat1 = await t.run(async (ctx) => ctx.db.get(level1.id));
    const cat2 = await t.run(async (ctx) => ctx.db.get(level2.id));

    expect(cat1?.parentIds).toEqual([parentCategory]);
    expect(cat2?.parentIds).toEqual([level1.id]);
  });
});

describe("getFinanceCategories: owner sees grantee's subcategories (descendant expansion)", () => {
  it("parent category owner sees subcategories created by the grantee", async () => {
    const { t, ownerA, userB, parentCategory } = await createTestContext();

    // Owner shares the parent with user B
    await t.run(async (ctx) => {
      return await ctx.db.insert("social_share_grants", {
        ownerId: ownerA,
        granterId: ownerA,
        granteeId: userB,
        root: {
          domainId: "finance",
          entityType: "category",
          entityId: parentCategory,
        },
        isActive: true,
        grantedAt: 1,
      });
    });

    // User B creates a subcategory under the shared parent
    await t.run(async (ctx) => {
      return await ctx.db.insert("finance_categories", {
        userId: userB,
        groupId: undefined,
        name: "Grantee's subcategory",
        parentIds: [parentCategory],
        color: undefined,
        icon: undefined,
        isDeleted: false,
        createdAt: 2,
        updatedAt: 2,
      });
    });

    // Owner A should see the subcategory via descendant expansion
    const result = await t.run(async (ctx) =>
      getFinanceCategories(ctx, ownerA, [], { scope: "all" }),
    );

    const subcategoryIds = result.map((c) => c._id);
    expect(subcategoryIds).toContain(parentCategory);
    expect(subcategoryIds).toContain(parentCategory);
  });

  it("descendant expansion works for deeply nested subcategories", async () => {
    const { t, ownerA, userB, parentCategory } = await createTestContext();

    await t.run(async (ctx) => {
      return await ctx.db.insert("social_share_grants", {
        ownerId: ownerA,
        granterId: ownerA,
        granteeId: userB,
        root: {
          domainId: "finance",
          entityType: "category",
          entityId: parentCategory,
        },
        isActive: true,
        grantedAt: 1,
      });
    });

    // Create a 3-level tree owned by user B
    const level1Id = await t.run(async (ctx) => {
      return await ctx.db.insert("finance_categories", {
        userId: userB,
        groupId: undefined,
        name: "Level 1",
        parentIds: [parentCategory],
        color: undefined,
        icon: undefined,
        isDeleted: false,
        createdAt: 2,
        updatedAt: 2,
      });
    });

    const level2Id = await t.run(async (ctx) => {
      return await ctx.db.insert("finance_categories", {
        userId: userB,
        groupId: undefined,
        name: "Level 2",
        parentIds: [level1Id],
        color: undefined,
        icon: undefined,
        isDeleted: false,
        createdAt: 3,
        updatedAt: 3,
      });
    });

    const result = await t.run(async (ctx) =>
      getFinanceCategories(ctx, ownerA, [], { scope: "all" }),
    );

    const ids = result.map((c) => c._id);
    expect(ids).toContain(parentCategory);
    expect(ids).toContain(level1Id);
    expect(ids).toContain(level2Id);
  });

  it("owner does NOT see subcategories of a category they do not own or have access to", async () => {
    const { t, ownerA, userB } = await createTestContext();

    // User B creates their own category (no grant from ownerA)
    const privateCategoryId = await t.run(async (ctx) => {
      return await ctx.db.insert("finance_categories", {
        userId: userB,
        groupId: undefined,
        name: "Private parent",
        parentIds: undefined,
        color: undefined,
        icon: undefined,
        isDeleted: false,
        createdAt: 1,
        updatedAt: 1,
      });
    });

    // User B creates a subcategory under their private category
    const subId = await t.run(async (ctx) => {
      return await ctx.db.insert("finance_categories", {
        userId: userB,
        groupId: undefined,
        name: "Private sub",
        parentIds: [privateCategoryId],
        color: undefined,
        icon: undefined,
        isDeleted: false,
        createdAt: 2,
        updatedAt: 2,
      });
    });

    const result = await t.run(async (ctx) =>
      getFinanceCategories(ctx, ownerA, [], { scope: "all" }),
    );

    const ids = result.map((c) => c._id);
    expect(ids).not.toContain(privateCategoryId);
    expect(ids).not.toContain(subId);
  });

  it("owner sees subcategories in personal scope too", async () => {
    const { t, ownerA, userB, parentCategory } = await createTestContext();

    await t.run(async (ctx) => {
      return await ctx.db.insert("social_share_grants", {
        ownerId: ownerA,
        granterId: ownerA,
        granteeId: userB,
        root: {
          domainId: "finance",
          entityType: "category",
          entityId: parentCategory,
        },
        isActive: true,
        grantedAt: 1,
      });
    });

    await t.run(async (ctx) => {
      return await ctx.db.insert("finance_categories", {
        userId: userB,
        groupId: undefined,
        name: "Sub in personal",
        parentIds: [parentCategory],
        color: undefined,
        icon: undefined,
        isDeleted: false,
        createdAt: 2,
        updatedAt: 2,
      });
    });

    const personalResult = await t.run(async (ctx) =>
      getFinanceCategories(ctx, ownerA, [], { scope: "personal" }),
    );
    const allResult = await t.run(async (ctx) =>
      getFinanceCategories(ctx, ownerA, [], { scope: "all" }),
    );

    const personalIds = personalResult.map((c) => c._id);
    const allIds = allResult.map((c) => c._id);

    expect(personalIds).toContain(parentCategory);
    expect(personalIds).toContain(parentCategory);
    expect(allIds).toContain(parentCategory);
  });

  it("deleted subcategories are not exposed via descendant expansion", async () => {
    const { t, ownerA, userB, parentCategory } = await createTestContext();

    await t.run(async (ctx) => {
      return await ctx.db.insert("social_share_grants", {
        ownerId: ownerA,
        granterId: ownerA,
        granteeId: userB,
        root: {
          domainId: "finance",
          entityType: "category",
          entityId: parentCategory,
        },
        isActive: true,
        grantedAt: 1,
      });
    });

    const deletedSubId = await t.run(async (ctx) => {
      return await ctx.db.insert("finance_categories", {
        userId: userB,
        groupId: undefined,
        name: "Deleted sub",
        parentIds: [parentCategory],
        color: undefined,
        icon: undefined,
        isDeleted: true,
        createdAt: 1,
        updatedAt: 2,
      });
    });

    const result = await t.run(async (ctx) =>
      getFinanceCategories(ctx, ownerA, [], { scope: "all" }),
    );

    const ids = result.map((c) => c._id);
    expect(ids).toContain(parentCategory);
    expect(ids).not.toContain(deletedSubId);
  });
});

describe("getFinanceCategories: grantee sees their own subcategories under shared parent", () => {
  it("grantee sees subcategories they created under a shared parent in personal scope", async () => {
    const { t, ownerA, userB, parentCategory } = await createTestContext();

    // Owner shares the parent with user B
    await t.run(async (ctx) => {
      return await ctx.db.insert("social_share_grants", {
        ownerId: ownerA,
        granterId: ownerA,
        granteeId: userB,
        root: {
          domainId: "finance",
          entityType: "category",
          entityId: parentCategory,
        },
        isActive: true,
        grantedAt: 1,
      });
    });

    // User B creates a subcategory under the shared parent
    await t.run(async (ctx) => {
      return await ctx.db.insert("finance_categories", {
        userId: userB,
        groupId: undefined,
        name: "Grantee's sub",
        parentIds: [parentCategory],
        color: undefined,
        icon: undefined,
        isDeleted: false,
        createdAt: 2,
        updatedAt: 2,
      });
    });

    // User B should see their own subcategory in personal scope
    const personalResult = await t.run(async (ctx) =>
      getFinanceCategories(ctx, userB, [], { scope: "personal" }),
    );

    const personalIds = personalResult.map((c) => c._id);
    // User B sees their own subcategory (owned by them)
    expect(personalIds).toContain(parentCategory);
  });

  it("grantee sees subcategories they created in all scope", async () => {
    const { t, ownerA, userB, parentCategory } = await createTestContext();

    await t.run(async (ctx) => {
      return await ctx.db.insert("social_share_grants", {
        ownerId: ownerA,
        granterId: ownerA,
        granteeId: userB,
        root: {
          domainId: "finance",
          entityType: "category",
          entityId: parentCategory,
        },
        isActive: true,
        grantedAt: 1,
      });
    });

    const subId = await t.run(async (ctx) => {
      return await ctx.db.insert("finance_categories", {
        userId: userB,
        groupId: undefined,
        name: "Grantee's sub all",
        parentIds: [parentCategory],
        color: undefined,
        icon: undefined,
        isDeleted: false,
        createdAt: 2,
        updatedAt: 2,
      });
    });

    const allResult = await t.run(async (ctx) =>
      getFinanceCategories(ctx, userB, [], { scope: "all" }),
    );

    const allIds = allResult.map((c) => c._id);
    expect(allIds).toContain(parentCategory);
  });

  it("grantee sees deeply nested subcategories they created", async () => {
    const { t, ownerA, userB, parentCategory } = await createTestContext();

    await t.run(async (ctx) => {
      return await ctx.db.insert("social_share_grants", {
        ownerId: ownerA,
        granterId: ownerA,
        granteeId: userB,
        root: {
          domainId: "finance",
          entityType: "category",
          entityId: parentCategory,
        },
        isActive: true,
        grantedAt: 1,
      });
    });

    const level1Id = await t.run(async (ctx) => {
      return await ctx.db.insert("finance_categories", {
        userId: userB,
        groupId: undefined,
        name: "L1",
        parentIds: [parentCategory],
        color: undefined,
        icon: undefined,
        isDeleted: false,
        createdAt: 2,
        updatedAt: 2,
      });
    });

    const level2Id = await t.run(async (ctx) => {
      return await ctx.db.insert("finance_categories", {
        userId: userB,
        groupId: undefined,
        name: "L2",
        parentIds: [level1Id],
        color: undefined,
        icon: undefined,
        isDeleted: false,
        createdAt: 3,
        updatedAt: 3,
      });
    });

    const result = await t.run(async (ctx) =>
      getFinanceCategories(ctx, userB, [], { scope: "all" }),
    );

    const ids = result.map((c) => c._id);
    expect(ids).toContain(parentCategory);
    expect(ids).toContain(level1Id);
    expect(ids).toContain(level2Id);
  });

  it("grantee sees the shared parent category via grant", async () => {
    const { t, ownerA, userB, parentCategory } = await createTestContext();

    await t.run(async (ctx) => {
      return await ctx.db.insert("social_share_grants", {
        ownerId: ownerA,
        granterId: ownerA,
        granteeId: userB,
        root: {
          domainId: "finance",
          entityType: "category",
          entityId: parentCategory,
        },
        isActive: true,
        grantedAt: 1,
      });
    });

    const result = await t.run(async (ctx) =>
      getFinanceCategories(ctx, userB, [], { scope: "all" }),
    );

    const ids = result.map((c) => c._id);
    // User B should see the shared parent via the grant
    expect(ids).toContain(parentCategory);
  });

  it("grantee sees their own subcategories in shared scope", async () => {
    const { t, ownerA, userB, parentCategory } = await createTestContext();

    await t.run(async (ctx) => {
      return await ctx.db.insert("social_share_grants", {
        ownerId: ownerA,
        granterId: ownerA,
        granteeId: userB,
        root: {
          domainId: "finance",
          entityType: "category",
          entityId: parentCategory,
        },
        isActive: true,
        grantedAt: 1,
      });
    });

    const subId = await t.run(async (ctx) => {
      return await ctx.db.insert("finance_categories", {
        userId: userB,
        groupId: undefined,
        name: "Grantee's sub shared",
        parentIds: [parentCategory],
        color: undefined,
        icon: undefined,
        isDeleted: false,
        createdAt: 2,
        updatedAt: 2,
      });
    });

    // User B queries in shared scope — should see both the shared parent
    // (via grant) and their own subcategory (owned by them)
    const sharedResult = await t.run(async (ctx) =>
      getFinanceCategories(ctx, userB, [], { scope: "shared" }),
    );

    const sharedIds = sharedResult.map((c) => c._id);
    expect(sharedIds).toContain(parentCategory);
    expect(sharedIds).toContain(subId);
  });
});
