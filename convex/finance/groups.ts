import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query } from "../_generated/server";
import { requireAuth } from "../authHelpers";

const MAX_SCOPED_QUERY_ROWS = 300;

async function listGroupMembers(
  ctx: any,
  groupId: Id<"finance_groups">,
): Promise<Doc<"finance_group_members">[]> {
  return await ctx.db
    .query("finance_group_members")
    .withIndex("by_group", (q: any) => q.eq("groupId", groupId))
    .take(MAX_SCOPED_QUERY_ROWS);
}

function normalizeName(value: string): string {
  const name = value.trim();
  if (!name) {
    throw new Error("El nombre es obligatorio");
  }
  return name;
}

export const createGroup = mutation({
  args: {
    name: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const now = Date.now();
    const groupId = await ctx.db.insert("finance_groups", {
      name: normalizeName(args.name),
      ownerId: userId,
      createdAt: now,
    });

    await ctx.db.insert("finance_group_members", {
      groupId,
      userId,
      role: "owner",
      createdAt: now,
    });

    return { id: groupId };
  },
});

export const addMember = mutation({
  args: {
    groupId: v.id("finance_groups"),
    memberId: v.id("users"),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const group = await ctx.db.get(args.groupId);
    if (!group) throw new Error("Grupo no encontrado");
    if (group.ownerId !== userId) throw new Error("Solo el owner puede gestionar miembros");
    if (args.memberId === group.ownerId) return { ok: true };

    const members = await listGroupMembers(ctx, group._id);
    if (members.some((row) => row.userId === args.memberId)) {
      return { ok: true };
    }

    await ctx.db.insert("finance_group_members", {
      groupId: group._id,
      userId: args.memberId,
      role: "member",
      createdAt: Date.now(),
    });

    return { ok: true };
  },
});

export const removeMember = mutation({
  args: {
    groupId: v.id("finance_groups"),
    memberId: v.id("users"),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const group = await ctx.db.get(args.groupId);
    if (!group) throw new Error("Grupo no encontrado");
    if (group.ownerId !== userId) throw new Error("Solo el owner puede gestionar miembros");
    if (args.memberId === group.ownerId) throw new Error("No puedes eliminar al owner");

    const members = await listGroupMembers(ctx, group._id);
    const rowToDelete = members.find((row) => row.userId === args.memberId);
    if (!rowToDelete) return { ok: true };

    await ctx.db.delete(rowToDelete._id);

    return { ok: true };
  },
});

export const listUserGroups = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    const [membershipRows, ownedRows] = await Promise.all([
      ctx.db
        .query("finance_group_members")
        .withIndex("by_user", (q: any) => q.eq("userId", userId))
        .take(MAX_SCOPED_QUERY_ROWS),
      ctx.db
        .query("finance_groups")
        .withIndex("by_owner", (q: any) => q.eq("ownerId", userId))
        .take(MAX_SCOPED_QUERY_ROWS),
    ]);

    const groupIds = new Set<Id<"finance_groups">>();
    for (const row of membershipRows) groupIds.add(row.groupId);
    for (const row of ownedRows) groupIds.add(row._id);

    const groups = await Promise.all(Array.from(groupIds).map((groupId) => ctx.db.get(groupId)));
    const validGroups = groups.filter((group): group is Doc<"finance_groups"> => group !== null);

    const membersByGroup = new Map<Id<"finance_groups">, Id<"users">[]>();
    for (const group of validGroups) {
      const rows = await listGroupMembers(ctx, group._id);
      membersByGroup.set(group._id, Array.from(new Set(rows.map((row) => row.userId))));
    }

    return validGroups.map((group) => ({
      id: group._id,
      name: group.name,
      ownerId: group.ownerId,
      memberIds: membersByGroup.get(group._id) ?? [group.ownerId],
      createdAt: group.createdAt,
    }));
  },
});
