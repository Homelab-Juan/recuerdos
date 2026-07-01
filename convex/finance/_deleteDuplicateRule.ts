import { mutation } from "../_generated/server";
import { Id } from "../_generated/dataModel";

export const run = mutation({
  handler: async (ctx) => {
    const ruleId = "s17etjx4sh10g2g4nehwvj424h89q2qh" as Id<"finance_budget_rules">;
    await ctx.db.patch(ruleId, { isDeleted: true, isActive: false });
    return { deleted: ruleId };
  },
});
