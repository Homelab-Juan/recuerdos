import { internalMutation } from "../_generated/server";

export const stripOldCategoryFields = internalMutation({
  handler: async (ctx) => {
    const categories = await ctx.db
      .query("finance_categories")
      .collect();

    for (const cat of categories) {
      const patch: Record<string, unknown> = {};

      // Strip deprecated parentId and type fields
      if (cat.parentId !== undefined) {
        patch.parentId = undefined;
      }
      if (cat.type !== undefined) {
        patch.type = undefined;
      }

      if (Object.keys(patch).length > 0) {
        await ctx.db.patch(cat._id, patch);
      }
    }

    return { migrated: categories.length };
  },
});
