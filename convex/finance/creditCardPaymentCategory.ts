// ── Auto-generated category for credit-card payments ────────────────────
//
// When a billing cycle closes, the auto-generated payment transaction in
// the parent checking account needs a category called
// "Credit Card Payment {account name}" (ES: "Pago Tarjeta de Crédito
// {account}"). If a category with that name already exists for the
// user (in the right group scope), reuse it; otherwise create it.
//
// Locale: the cycle recurring captures `cycleLocale` at open time
// (see convex/finance/cycleOpen.ts). The safety-net cron (Phase 4)
// passes "es" as the default since it has no client context. The
// localized strings below MUST stay in sync with the matching
// `credit_card_payment_category` key in i18n/en.ts and i18n/es.ts.
// If you add a new locale, add a row here AND in both i18n files.

import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

type Locale = "es" | "en";

const CATEGORY_TEMPLATES: Record<Locale, string> = {
  en: "Credit Card Payment {account}",
  es: "Pago Tarjeta de Crédito {account}",
};

const CATEGORY_COLOR = "#7c3aed";
const CATEGORY_ICON = "💳";

function renderTemplate(template: string, accountName: string): string {
  return template.replace("{account}", accountName);
}

export type FindOrCreateCategoryArgs = {
  userId: Id<"users">;
  groupId?: Id<"finance_groups">;
  accountName: string;
  locale: Locale;
};

export type FindOrCreateCategoryResult = {
  categoryId: Id<"finance_categories">;
  wasCreated: boolean;
};

/**
 * Look up the auto-generated credit-card-payment category for this
 * user, group, and account name. If none exists, create it.
 *
 * The lookup is by name (per the project convention: categories store
 * a literal name, no per-locale variant). Same name + same userId +
 * same groupId = same category. This means renaming a credit card
 * after a cycle has closed does NOT re-target the existing payment
 * transactions' category; the user would need to manually merge if
 * they want a new card's cycle to land in a new category.
 */
export async function findOrCreateCreditCardPaymentCategory(
  ctx: MutationCtx,
  args: FindOrCreateCategoryArgs,
): Promise<FindOrCreateCategoryResult> {
  const template = CATEGORY_TEMPLATES[args.locale] ?? CATEGORY_TEMPLATES.es;
  const name = renderTemplate(template, args.accountName);

  // Find by user + name + group scope. The existing categories index
  // by_userId_isDeleted gives us a narrow set; we filter in-memory
  // for name + groupId. For a typical user with a handful of credit
  // cards, this is at most a few rows.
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
    isDeleted: false,
    createdAt: now,
    updatedAt: now,
  });
  return { categoryId, wasCreated: true };
}
