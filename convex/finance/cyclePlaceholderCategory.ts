// ── Placeholder category for the billing-cycle anchor ─────────────────────
//
// The `finance_recurring` schema requires a `categoryId`. The billing-
// cycle row (kind="billing_cycle") is bookkeeping, not a transaction-
// producing recurring — the category is just an anchor, never shown
// to the user as a transaction. But the schema still requires it.
//
// Consequence: when a user creates a credit account before they've
// created any categories of their own, we have nothing to point
// `categoryId` at. Rather than refusing the create or making the
// schema field optional, we auto-create a placeholder category
// ("Other" / "Otros" depending on locale) and use that. The user
// can rename or delete it like any other category. The category is
// scoped to the same userId + groupId as the account, so group
// boundaries are respected.
//
// This is intentionally a thin, find-or-create helper. It does NOT
// deduplicate against user-created categories named "Other" — the
// auto-created one is just a regular category the user owns.

import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

type Locale = "es" | "en";

const CATEGORY_TEMPLATES: Record<Locale, string> = {
  en: "Other",
  es: "Otros",
};

const CATEGORY_COLOR = "#6b7280";
const CATEGORY_ICON = "📁";

export type FindOrCreatePlaceholderCategoryArgs = {
  userId: Id<"users">;
  groupId?: Id<"finance_groups">;
  locale: Locale;
};

export type FindOrCreatePlaceholderCategoryResult = {
  categoryId: Id<"finance_categories">;
  wasCreated: boolean;
};

/**
 * Look up the user's placeholder category in the right scope, and
 * create it if it doesn't exist. Scope: same userId + same groupId +
 * name = same row. Mirrors the lookup convention used by
 * `findOrCreateCreditCardPaymentCategory`.
 */
export async function findOrCreateCyclePlaceholderCategory(
  ctx: MutationCtx,
  args: FindOrCreatePlaceholderCategoryArgs,
): Promise<FindOrCreatePlaceholderCategoryResult> {
  const name = CATEGORY_TEMPLATES[args.locale] ?? CATEGORY_TEMPLATES.es;

  const candidates = await ctx.db
    .query("finance_categories")
    .withIndex("by_userId_isDeleted", (q) =>
      q.eq("userId", args.userId).eq("isDeleted", false))
    .filter((q) => q.eq(q.field("name"), name))
    .collect();

  const match = candidates.find((c) => c.groupId === args.groupId);
  if (match) {
    return { categoryId: match._id, wasCreated: false };
  }

  const now = Date.now();
  const categoryId = await ctx.db.insert("finance_categories", {
    userId: args.userId,
    groupId: args.groupId,
    name,
    color: CATEGORY_COLOR,
    icon: CATEGORY_ICON,
    // Mark the placeholder as a system category so it's hidden
    // from the user's category UI. See the schema comment on
    // `finance_categories.isSystem` and the filter in
    // getFinanceCategories (convex/finance/categories.ts).
    isSystem: true,
    isDeleted: false,
    createdAt: now,
    updatedAt: now,
  });
  return { categoryId, wasCreated: true };
}
