// ── Auto-generated category for credit-card payments ────────────────────
//
// When a billing cycle closes, the auto-generated payment transaction in
// the parent checking account needs a category. There is ONE category per
// user (not one per account), hidden from the UI picker via isSystem: true.
//
// Locale: the cycle recurring captures `cycleLocale` at open time
// (see convex/finance/cycleOpen.ts). The safety-net cron (Phase 4)
// passes "es" as the default since it has no client context. The
// localized strings below MUST stay in sync with the matching
// `credit_card_payment_category` key in i18n/en.ts and i18n/es.ts.
// If you add a new locale, add a row here AND in both i18n files.

import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { bumpWatermark } from "../sync/watermark";

type Locale = "es" | "en";

const CATEGORY_NAMES: Record<Locale, string> = {
  en: "Credit Card Payment",
  es: "Pago Tarjeta de Crédito",
};

const CATEGORY_COLOR = "#7c3aed";
const CATEGORY_ICON = "💳";

export type FindOrCreateCategoryArgs = {
  userId: Id<"users">;
  locale: Locale;
};

export type FindOrCreateCategoryResult = {
  categoryId: Id<"finance_categories">;
  wasCreated: boolean;
};

/**
 * Look up the auto-generated credit-card-payment category for this
 * user and group. If none exists, create it with isSystem: true
 * (hidden from the UI category picker).
 *
 * The lookup is by name (per the project convention: categories store
 * a literal name, no per-locale variant). Same name + same userId +
 * same groupId = same category.
 */
export async function findOrCreateCreditCardPaymentCategory(
  ctx: MutationCtx,
  args: FindOrCreateCategoryArgs,
): Promise<FindOrCreateCategoryResult> {
  const name = CATEGORY_NAMES[args.locale] ?? CATEGORY_NAMES.es;

  const candidates = await ctx.db
    .query("finance_categories")
    .withIndex("by_userId", (q) => q.eq("userId", args.userId))
    .filter((q) => q.eq(q.field("name"), name))
    .collect();

  const match = candidates[0];
  if (match) {
    return { categoryId: match._id, wasCreated: false };
  }

  const now = Date.now();
  const categoryId = await ctx.db.insert("finance_categories", {
    userId: args.userId,
    name,
    color: CATEGORY_COLOR,
    icon: CATEGORY_ICON,
    isSystem: true,
    createdAt: now,
    updatedAt: now,
  });
  await bumpWatermark(ctx, args.userId);
  return { categoryId, wasCreated: true };
}
