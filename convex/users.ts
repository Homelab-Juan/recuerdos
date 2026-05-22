import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import type { MutationCtx } from "./_generated/server";
import { mutation, query } from "./_generated/server";
import { requireAuth } from "./authHelpers";

export const viewer = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) {
      return null;
    }
    return await ctx.db.get(userId);
  },
});

export const normalizeUserId = query({
  args: {
    userId: v.string(),
  },
  handler: async (ctx, args) => {
    return ctx.db.normalizeId("users", args.userId);
  },
});

export const getUsersPublicProfiles = query({
  args: { userIds: v.array(v.id("users")) },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new Error("Not authenticated");
    }

    const profiles: Record<string, { name: string | null; email: string | null; image: string | null } | null> = {};
    for (const uid of args.userIds) {
      const user = await ctx.db.get(uid);
      profiles[uid] = user ? { name: user.name ?? null, email: user.email ?? null, image: user.image ?? null } : null;
    }
    return profiles;
  },
});

function generateUserSecret(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `rcd_${hex}`;
}

async function issueUniqueSecret(ctx: MutationCtx): Promise<string> {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const secret = generateUserSecret();
    const exists = await ctx.db
      .query("userIngestionSecrets")
      .withIndex("by_secret", (q) => q.eq("secret", secret))
      .first();
    if (!exists) return secret;
  }
  throw new Error("No se pudo generar un secreto único");
}

export const getExternalIngestionSecret = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    const secretDoc = await ctx.db
      .query("userIngestionSecrets")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();

    return secretDoc?.secret ?? null;
  },
});

export const ensureExternalIngestionSecret = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await requireAuth(ctx);
    const existing = await ctx.db
      .query("userIngestionSecrets")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();

    if (existing) {
      return { secret: existing.secret, createdAt: existing.createdAt };
    }

    const now = Date.now();
    const secret = await issueUniqueSecret(ctx);
    await ctx.db.insert("userIngestionSecrets", {
      userId,
      secret,
      createdAt: now,
    });

    return { secret, createdAt: now };
  },
});

export const regenerateExternalIngestionSecret = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await requireAuth(ctx);
    const now = Date.now();
    const secret = await issueUniqueSecret(ctx);
    const existing = await ctx.db
      .query("userIngestionSecrets")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();

    if (existing) {
      await ctx.db.patch(existing._id, {
        secret,
        rotatedAt: now,
      });
    } else {
      await ctx.db.insert("userIngestionSecrets", {
        userId,
        secret,
        createdAt: now,
        rotatedAt: now,
      });
    }

    return { secret, rotatedAt: now };
  },
});
