// Tests for the Phase E server-side hard-reject of
// `paymentDay < resetDay` in `createAccount` and `updateAccount`.
// The validation is in lib/finance/cycleValidation.ts; this file
// exercises the integration with the mutations to ensure the
// server throws the same i18n key the form surfaces.

/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";
import { PAYMENT_DAY_BEFORE_RESET_DAY_KEY } from "../../lib/finance/cycleValidation";

const modules = import.meta.glob([
  "../**/*.ts",
  "!../**/*.test.ts",
  "!../tests/**/*.ts",
]);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const anyApi = api as any;

async function setup(
  t: ReturnType<typeof convexTest>,
  opts: { timezone?: string; closingTime?: string } = {},
): Promise<{
  userId: Id<"users">;
  checkingId: Id<"finance_accounts">;
}> {
  const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
  const checkingId = await t.run(async (ctx) =>
    ctx.db.insert("finance_accounts", {
      userId,
      name: "Checking",
      type: "checking",
      currency: "EUR",
      initialBalance: 0,
      currentBalance: 0,
      isDeleted: false,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
  return { userId, checkingId };
}

describe("createAccount — paymentDay/resetDay validation (Phase E)", () => {
  it("accepts the user's actual config (paymentDay=0, resetDay=26)", async () => {
    const t = convexTest({ schema, modules });
    const { userId, checkingId } = await setup(t);
    const id = await t
      .withIdentity({ subject: userId })
      .mutation(anyApi["finance/accounts"].createAccount, {
        name: "Sabadell C",
        type: "credit",
        currency: "EUR",
        initialBalance: 0,
        parentAccountId: checkingId,
        paymentDay: 0,
        resetDay: 26,
        closingTime: "00:13",
        timezone: "Europe/Madrid",
      });
    expect(id).toBeDefined();
  });

  it("rejects paymentDay=5, resetDay=26 (the pathological config)", async () => {
    const t = convexTest({ schema, modules });
    const { userId, checkingId } = await setup(t);
    await expect(
      t
        .withIdentity({ subject: userId })
        .mutation(anyApi["finance/accounts"].createAccount, {
          name: "Bad",
          type: "credit",
          currency: "EUR",
          initialBalance: 0,
          parentAccountId: checkingId,
          paymentDay: 5,
          resetDay: 26,
          closingTime: "00:13",
          timezone: "Europe/Madrid",
        }),
    ).rejects.toThrow(PAYMENT_DAY_BEFORE_RESET_DAY_KEY);
  });

  it("rejects paymentDay=10, resetDay=0 (resetDay=0 → 28 in Feb; 10 < 28)", async () => {
    const t = convexTest({ schema, modules });
    const { userId, checkingId } = await setup(t);
    await expect(
      t
        .withIdentity({ subject: userId })
        .mutation(anyApi["finance/accounts"].createAccount, {
          name: "Bad",
          type: "credit",
          currency: "EUR",
          initialBalance: 0,
          parentAccountId: checkingId,
          paymentDay: 10,
          resetDay: 0,
          closingTime: "00:13",
          timezone: "Europe/Madrid",
        }),
    ).rejects.toThrow(PAYMENT_DAY_BEFORE_RESET_DAY_KEY);
  });

  it("accepts paymentDay=10, resetDay=10 (equal, valid in all months)", async () => {
    const t = convexTest({ schema, modules });
    const { userId, checkingId } = await setup(t);
    const id = await t
      .withIdentity({ subject: userId })
      .mutation(anyApi["finance/accounts"].createAccount, {
        name: "Ok",
        type: "credit",
        currency: "EUR",
        initialBalance: 0,
        parentAccountId: checkingId,
        paymentDay: 10,
        resetDay: 10,
        closingTime: "00:13",
        timezone: "Europe/Madrid",
      });
    expect(id).toBeDefined();
  });

  it("accepts paymentDay=0, resetDay=0 (both clamp to last day)", async () => {
    const t = convexTest({ schema, modules });
    const { userId, checkingId } = await setup(t);
    const id = await t
      .withIdentity({ subject: userId })
      .mutation(anyApi["finance/accounts"].createAccount, {
        name: "Ok",
        type: "credit",
        currency: "EUR",
        initialBalance: 0,
        parentAccountId: checkingId,
        paymentDay: 0,
        resetDay: 0,
        closingTime: "00:13",
        timezone: "Europe/Madrid",
      });
    expect(id).toBeDefined();
  });

  it("ignores the validation for non-credit accounts (no paymentDay/resetDay semantics)", async () => {
    const t = convexTest({ schema, modules });
    const { userId } = await setup(t);
    // No parentAccountId, no paymentDay/resetDay. Should succeed.
    const id = await t
      .withIdentity({ subject: userId })
      .mutation(anyApi["finance/accounts"].createAccount, {
        name: "Savings",
        type: "savings",
        currency: "EUR",
        initialBalance: 0,
      });
    expect(id).toBeDefined();
  });
});

describe("updateAccount — paymentDay/resetDay validation (Phase E)", () => {
  it("rejects an edit that creates a paymentDay < resetDay config", async () => {
    const t = convexTest({ schema, modules });
    const { userId, checkingId } = await setup(t);
    const createResult = await t
      .withIdentity({ subject: userId })
      .mutation(anyApi["finance/accounts"].createAccount, {
        name: "Card",
        type: "credit",
        currency: "EUR",
        initialBalance: 0,
        parentAccountId: checkingId,
        paymentDay: 10,
        resetDay: 5,
        closingTime: "00:13",
        timezone: "Europe/Madrid",
      });
    const accountId = (createResult as { id: Id<"finance_accounts"> }).id;
    // Now try to edit paymentDay to a value < resetDay. The
    // existing resetDay=5 stays; paymentDay=3 < resetDay=5.
    await expect(
      t
        .withIdentity({ subject: userId })
        .mutation(anyApi["finance/accounts"].updateAccount, {
          accountId,
          paymentDay: 3,
        }),
    ).rejects.toThrow(PAYMENT_DAY_BEFORE_RESET_DAY_KEY);
  });

  it("accepts an edit where paymentDay stays >= resetDay", async () => {
    const t = convexTest({ schema, modules });
    const { userId, checkingId } = await setup(t);
    const createResult = await t
      .withIdentity({ subject: userId })
      .mutation(anyApi["finance/accounts"].createAccount, {
        name: "Card",
        type: "credit",
        currency: "EUR",
        initialBalance: 0,
        parentAccountId: checkingId,
        paymentDay: 10,
        resetDay: 5,
        closingTime: "00:13",
        timezone: "Europe/Madrid",
      });
    const accountId = (createResult as { id: Id<"finance_accounts"> }).id;
    // Edit resetDay to a smaller value (still <= paymentDay).
    const result = await t
      .withIdentity({ subject: userId })
      .mutation(anyApi["finance/accounts"].updateAccount, {
        accountId,
        resetDay: 3,
      });
    expect(result).toBeDefined();
  });

  it("uses the existing values when only one of paymentDay/resetDay is provided", async () => {
    // updateAccount with only paymentDay: 20 (resetDay left at 26
    // from the existing account). 20 < 26 → reject.
    const t = convexTest({ schema, modules });
    const { userId, checkingId } = await setup(t);
    const createResult = await t
      .withIdentity({ subject: userId })
      .mutation(anyApi["finance/accounts"].createAccount, {
        name: "Card",
        type: "credit",
        currency: "EUR",
        initialBalance: 0,
        parentAccountId: checkingId,
        paymentDay: 30,
        resetDay: 26,
        closingTime: "00:13",
        timezone: "Europe/Madrid",
      });
    const accountId = (createResult as { id: Id<"finance_accounts"> }).id;
    await expect(
      t
        .withIdentity({ subject: userId })
        .mutation(anyApi["finance/accounts"].updateAccount, {
          accountId,
          paymentDay: 20,
        }),
    ).rejects.toThrow(PAYMENT_DAY_BEFORE_RESET_DAY_KEY);
  });
});
