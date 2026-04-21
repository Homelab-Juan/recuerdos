import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { mutation, query } from "./_generated/server";
import { requireAuth } from "./authHelpers";

const FINANCE_TRACKER_TYPES = {
  transaction: "finance_transaction",
  account: "finance_account",
  category: "finance_category",
  plan: "finance_plan",
  loan: "finance_loan",
  saving: "finance_saving",
} as const;

const ACCOUNT_TYPES = ["bank", "cash", "virtual"] as const;
const CATEGORY_TYPES = ["income", "expense", "saving", "loan"] as const;
const TRANSACTION_KINDS = ["income", "expense", "transfer", "loan_payment", "saving"] as const;
const PLAN_TYPES = ["income", "expense", "saving", "loan_payment"] as const;
const PLAN_FREQUENCIES = ["monthly", "yearly", "custom"] as const;
const PLAN_VARIABILITY = ["fixed", "variable"] as const;
const PLAN_PRORATION = ["none", "monthly"] as const;
const LOAN_TYPES = ["external", "internal"] as const;

const ACCOUNT_TYPE_SET = new Set<string>(ACCOUNT_TYPES);
const CATEGORY_TYPE_SET = new Set<string>(CATEGORY_TYPES);
const TRANSACTION_KIND_SET = new Set<string>(TRANSACTION_KINDS);
const PLAN_TYPE_SET = new Set<string>(PLAN_TYPES);
const PLAN_FREQUENCY_SET = new Set<string>(PLAN_FREQUENCIES);
const PLAN_VARIABILITY_SET = new Set<string>(PLAN_VARIABILITY);
const PLAN_PRORATION_SET = new Set<string>(PLAN_PRORATION);
const LOAN_TYPE_SET = new Set<string>(LOAN_TYPES);

const MAX_MONTHLY_RANGE_YEARS = 5;
const MAX_SCOPED_QUERY_ROWS = 1000;
const AMOUNT_TOLERANCE = 0.01;
const MAX_LIST_TRANSACTIONS = 300;

type FinanceTransactionKind = (typeof TRANSACTION_KINDS)[number];
type FinanceCategoryType = (typeof CATEGORY_TYPES)[number];
type FinancePlanFrequency = (typeof PLAN_FREQUENCIES)[number];
type FinancePlanType = (typeof PLAN_TYPES)[number];
type FinanceSplitStatus = "draft" | "final";
type FinanceScope = "personal" | "group" | "all";

type ScopeArgs = {
  scope: FinanceScope;
  groupId?: Id<"finance_groups">;
};

const KIND_TO_CATEGORY_TYPE: Record<FinanceTransactionKind, FinanceCategoryType | null> = {
  income: "income",
  expense: "expense",
  saving: "saving",
  loan_payment: "loan",
  transfer: null,
};

type FinanceTransactionData = {
  accountId: Id<"trackerItems">;
  amount: number;
  categoryId: Id<"trackerItems">;
  kind: FinanceTransactionKind;
  toAccountId?: Id<"trackerItems">;
  loanId?: Id<"trackerItems">;
  savingId?: Id<"trackerItems">;
  splitGroupId?: string;
  splitStatus?: FinanceSplitStatus;
  externalRef?: string;
  participants?: Array<{
    userId: Id<"users">;
    share: number;
  }>;
  tags?: string[];
  receiptPath?: string;
};

type FinanceCategoryData = {
  name: string;
  type: FinanceCategoryType;
  parentId?: Id<"trackerItems">;
  color?: string;
  icon?: string;
};

type FinanceAccountData = {
  name: string;
  type: "bank" | "cash" | "virtual";
  currency: "EUR";
  initialBalance: number;
};

type FinanceLoanData = {
  name: string;
  principal: number;
  interestRate: number;
  termMonths: number;
  startDate: string;
  type: "external" | "internal";
};

type FinanceSavingData = {
  name: string;
  targetAmount: number;
  targetDate?: string;
};

type FinancePlanData = {
  type: FinancePlanType;
  categoryId: Id<"trackerItems">;
  amount: number;
  frequency: FinancePlanFrequency;
  month?: number;
  startDate: string;
  endDate?: string;
  proration?: "none" | "monthly";
  variability: "fixed" | "variable";
};

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function toDayKey(date: Date): string {
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

function dayKeyToUtcMs(dayKey: string): number {
  return new Date(`${dayKey}T00:00:00.000Z`).getTime();
}

function parseMonthKey(monthKey: string): { year: number; month: number } {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!match) {
    throw new Error("Formato de mes invalido. Usa YYYY-MM");
  }

  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  if (month < 1 || month > 12) {
    throw new Error("Mes invalido");
  }

  return { year, month };
}

function getMonthRange(monthKey: string): {
  startMs: number;
  endMsExclusive: number;
  startDayKey: string;
  endDayKeyInclusive: string;
} {
  const { year, month } = parseMonthKey(monthKey);
  const start = Date.UTC(year, month - 1, 1, 0, 0, 0, 0);
  const end = Date.UTC(year, month, 1, 0, 0, 0, 0);

  const startDayKey = toDayKey(new Date(start));
  const endDay = new Date(end - 1);
  const endDayKeyInclusive = toDayKey(endDay);

  return {
    startMs: start,
    endMsExclusive: end,
    startDayKey,
    endDayKeyInclusive,
  };
}

function ensureDayKey(dayKey: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) {
    throw new Error("Fecha invalida. Usa YYYY-MM-DD");
  }
}

function ensureDateWindow(startDate: string, endDate?: string): void {
  ensureDayKey(startDate);
  if (!endDate) return;
  ensureDayKey(endDate);
  if (endDate < startDate) {
    throw new Error("Rango de fechas invalido");
  }
}

function sanitizeTags(tags?: string[]): string[] | undefined {
  if (!tags) return undefined;
  const cleaned = tags.map((tag) => tag.trim()).filter((tag) => tag.length > 0);
  return cleaned.length > 0 ? cleaned : undefined;
}

function normalizeExternalRef(value?: string): string | undefined {
  if (!value) return undefined;
  const normalized = value.trim();
  return normalized.length > 0 ? normalized : undefined;
}

function normalizeScopeArgs(args: ScopeArgs): ScopeArgs {
  if (args.scope === "group" && !args.groupId) {
    throw new Error("groupId es obligatorio cuando scope=group");
  }
  if (args.scope !== "group" && args.groupId) {
    throw new Error("groupId solo se permite cuando scope=group");
  }
  return args;
}

function matchesScope(groupId: Id<"finance_groups"> | undefined, scopeArgs: ScopeArgs): boolean {
  if (scopeArgs.scope === "personal") return !groupId;
  if (scopeArgs.scope === "group") return groupId === scopeArgs.groupId;
  return true;
}

function normalizeName(value: string): string {
  const name = value.trim();
  if (!name) {
    throw new Error("El nombre es obligatorio");
  }
  return name;
}

function isFinanceSplitStatus(value: unknown): value is FinanceSplitStatus {
  return value === "draft" || value === "final";
}

function isDraftSplit(tx: { splitGroupId?: string; splitStatus?: FinanceSplitStatus }): boolean {
  return Boolean(tx.splitGroupId) && tx.splitStatus === "draft";
}

function getExpectedCategoryTypeForKind(kind: FinanceTransactionKind): FinanceCategoryType | null {
  return KIND_TO_CATEGORY_TYPE[kind];
}

function assertTransactionCategoryCompatibility(kind: FinanceTransactionKind, categoryType: FinanceCategoryType): void {
  const expectedCategoryType = getExpectedCategoryTypeForKind(kind);
  if (expectedCategoryType === null) return;
  if (categoryType !== expectedCategoryType) {
    throw new Error("Categoria incompatible con el tipo de transaccion");
  }
}

async function getTrackerByType(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  type: string,
): Promise<Doc<"userTrackers"> | null> {
  return await ctx.db
    .query("userTrackers")
    .withIndex("by_user_type", (q) => q.eq("userId", userId).eq("type", type))
    .unique();
}

async function getUserGroupIds(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
): Promise<Id<"finance_groups">[]> {
  const [owned, membershipRows] = await Promise.all([
    ctx.db
      .query("finance_groups")
      .withIndex("by_owner", (q) => q.eq("ownerId", userId))
      .take(MAX_SCOPED_QUERY_ROWS),
    ctx.db
      .query("finance_group_members")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(MAX_SCOPED_QUERY_ROWS),
  ]);

  const ids = new Set<Id<"finance_groups">>();
  for (const g of owned) ids.add(g._id);
  for (const row of membershipRows) ids.add(row.groupId);
  return Array.from(ids);
}

async function listGroupMembers(
  ctx: QueryCtx | MutationCtx,
  groupId: Id<"finance_groups">,
): Promise<Doc<"finance_group_members">[]> {
  return await ctx.db
    .query("finance_group_members")
    .withIndex("by_group", (q) => q.eq("groupId", groupId))
    .take(MAX_SCOPED_QUERY_ROWS);
}

async function getGroupMemberIds(
  ctx: QueryCtx | MutationCtx,
  groupId: Id<"finance_groups">,
): Promise<Set<Id<"users">>> {
  const rows = await listGroupMembers(ctx, groupId);
  return new Set(rows.map((row) => row.userId));
}

function assertUserHasAccess(
  record: { userId: Id<"users">; groupId?: Id<"finance_groups"> },
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
): void {
  if (record.userId === userId) return;
  if (record.groupId && userGroupIds.includes(record.groupId)) return;
  throw new Error("Elemento no encontrado");
}

async function requireGroupMembership(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  groupId: Id<"finance_groups">,
  userGroupIds?: Id<"finance_groups">[],
): Promise<Doc<"finance_groups">> {
  const group = await ctx.db.get(groupId);
  if (!group) throw new Error("Grupo no encontrado");
  const allowed = userGroupIds ? userGroupIds.includes(groupId) : group.ownerId === userId;
  if (!allowed) throw new Error("Sin acceso al grupo");
  return group;
}

function assertSameScope(
  entityLabel: string,
  expectedGroupId: Id<"finance_groups"> | undefined,
  actualGroupId: Id<"finance_groups"> | undefined,
): void {
  if (expectedGroupId === actualGroupId) return;
  throw new Error(`${entityLabel} debe pertenecer al mismo scope`);
}

function normalizeParticipants(
  participants?: Array<{ userId: Id<"users">; share: number }>,
): Array<{ userId: Id<"users">; share: number }> | undefined {
  if (!participants || participants.length === 0) return undefined;
  return participants;
}

async function validateParticipants(
  ctx: QueryCtx | MutationCtx,
  participants: Array<{ userId: Id<"users">; share: number }> | undefined,
  amount: number,
  group: Doc<"finance_groups"> | null,
): Promise<void> {
  if (!participants || participants.length === 0) return;
  if (!group) {
    throw new Error("participants solo se permite en transacciones de grupo");
  }

  const memberSet = await getGroupMemberIds(ctx, group._id);
  memberSet.add(group.ownerId);
  let shareTotal = 0;
  for (const participant of participants) {
    if (!Number.isFinite(participant.share)) {
      throw new Error("participants.share invalido");
    }
    if (participant.share <= 0) {
      throw new Error("participants.share debe ser mayor que cero");
    }
    if (!memberSet.has(participant.userId)) {
      throw new Error("Todos los participants deben pertenecer al grupo");
    }
    shareTotal += participant.share;
  }
  if (Math.abs(shareTotal - amount) >= AMOUNT_TOLERANCE) {
    throw new Error("La suma de participants.share debe ser igual al importe");
  }
}

async function ensureTrackerByType(
  ctx: MutationCtx,
  userId: Id<"users">,
  type: string,
  name: string,
): Promise<Doc<"userTrackers">> {
  const existing = await getTrackerByType(ctx, userId, type);
  if (existing) return existing;

  const now = Date.now();
  const trackerId = await ctx.db.insert("userTrackers", {
    userId,
    type,
    name,
    enabled: true,
    sortOrder: 0,
    config: { currency: "EUR" },
    lastEventAt: undefined,
    archivedAt: undefined,
  });
  const created = await ctx.db.get(trackerId);
  if (!created) {
    throw new Error("No se pudo crear el tracker financiero");
  }

  await ctx.db.patch(trackerId, {
    lastEventAt: created.lastEventAt,
    archivedAt: created.archivedAt,
    config: { ...created.config, initializedAt: now },
  });

  const patched = await ctx.db.get(trackerId);
  if (!patched) throw new Error("No se pudo inicializar el tracker financiero");
  return patched;
}

async function requireOwnedItem(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  itemId: Id<"trackerItems">,
  expectedType?: string,
): Promise<Doc<"trackerItems">> {
  const item = await ctx.db.get(itemId);
  if (!item || item.deletedAt) {
    throw new Error("Elemento no encontrado");
  }
  assertUserHasAccess(item, userId, userGroupIds);
  if (expectedType && item.trackerType !== expectedType) {
    throw new Error("Tipo de elemento invalido");
  }
  return item;
}

async function getFinanceCategories(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  scopeArgs: ScopeArgs,
): Promise<Doc<"trackerItems">[]> {
  const normalizedScope = normalizeScopeArgs(scopeArgs);
  let categories: Doc<"trackerItems">[] = [];

  if (normalizedScope.scope === "personal") {
    categories = await ctx.db
      .query("trackerItems")
      .withIndex("by_user_tracker_type", (q) => q.eq("userId", userId).eq("trackerType", FINANCE_TRACKER_TYPES.category))
      .take(MAX_SCOPED_QUERY_ROWS);
  } else if (normalizedScope.scope === "group") {
    await requireGroupMembership(ctx, userId, normalizedScope.groupId!, userGroupIds);
    categories = await ctx.db
      .query("trackerItems")
      .withIndex("by_group_tracker_type", (q) =>
        q.eq("groupId", normalizedScope.groupId).eq("trackerType", FINANCE_TRACKER_TYPES.category),
      )
      .take(MAX_SCOPED_QUERY_ROWS);
  } else {
    const personal = await ctx.db
      .query("trackerItems")
      .withIndex("by_user_tracker_type", (q) => q.eq("userId", userId).eq("trackerType", FINANCE_TRACKER_TYPES.category))
      .take(MAX_SCOPED_QUERY_ROWS);

    const grouped = await Promise.all(
      userGroupIds.map((groupId) =>
        ctx.db
          .query("trackerItems")
          .withIndex("by_group_tracker_type", (q) => q.eq("groupId", groupId).eq("trackerType", FINANCE_TRACKER_TYPES.category))
          .take(MAX_SCOPED_QUERY_ROWS),
      ),
    );

    categories = [...personal, ...grouped.flat()];
  }

  return categories.filter((item) => !item.deletedAt);
}

async function isLeafCategory(
  ctx: QueryCtx | MutationCtx,
  category: Doc<"trackerItems">,
  categoryId: Id<"trackerItems">,
): Promise<boolean> {
  const children = category.groupId
    ? await ctx.db
        .query("trackerItems")
        .withIndex("by_group_parent", (q) => q.eq("groupId", category.groupId).eq("parentId", categoryId))
        .take(1)
    : await ctx.db
        .query("trackerItems")
        .withIndex("by_user_parent", (q) => q.eq("userId", category.userId).eq("parentId", categoryId))
        .take(1);

  return children.filter((child) => !child.deletedAt && child.trackerType === FINANCE_TRACKER_TYPES.category).length === 0;
}

async function ensureCategoryLeaf(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  categoryId: Id<"trackerItems">,
): Promise<Doc<"trackerItems">> {
  const category = await requireOwnedItem(ctx, userId, userGroupIds, categoryId, FINANCE_TRACKER_TYPES.category);
  const leaf = await isLeafCategory(ctx, category, categoryId);
  if (!leaf) {
    throw new Error("Solo se pueden usar categorias hoja en transacciones");
  }
  return category;
}

function readCategoryData(item: Doc<"trackerItems">): FinanceCategoryData {
  return item.attributes as FinanceCategoryData;
}

function readAccountData(item: Doc<"trackerItems">): FinanceAccountData {
  return item.attributes as FinanceAccountData;
}

function readPlanData(item: Doc<"trackerItems">): FinancePlanData {
  return item.attributes as FinancePlanData;
}

function readLoanData(item: Doc<"trackerItems">): FinanceLoanData {
  return item.attributes as FinanceLoanData;
}

function readSavingData(item: Doc<"trackerItems">): FinanceSavingData {
  return item.attributes as FinanceSavingData;
}

function coerceTransactionFromDoc(doc: Doc<"trackerEvents">): (FinanceTransactionData & {
  _id: Id<"trackerEvents">;
  dayKey: string;
  occurredAt: number;
  groupId?: Id<"finance_groups">;
  deletedAt?: number;
}) | null {
  if (doc.trackerType !== FINANCE_TRACKER_TYPES.transaction) return null;
  if (!doc.accountId || !doc.categoryId || !doc.transactionKind || typeof doc.amount !== "number") return null;
  if (!TRANSACTION_KIND_SET.has(doc.transactionKind)) return null;

  const amount = doc.amount;
  if (!(amount > 0)) return null;

  const dataObj = doc.data && typeof doc.data === "object" ? (doc.data as Record<string, unknown>) : null;
  const splitStatusValue =
    isFinanceSplitStatus(doc.splitStatus)
      ? doc.splitStatus
      : dataObj && isFinanceSplitStatus(dataObj.splitStatus)
        ? dataObj.splitStatus
        : undefined;

  const base: FinanceTransactionData & {
    _id: Id<"trackerEvents">;
    dayKey: string;
    occurredAt: number;
    groupId?: Id<"finance_groups">;
    deletedAt?: number;
  } = {
    _id: doc._id,
    dayKey: doc.dayKey,
    occurredAt: doc.occurredAt,
    ...(doc.groupId ? { groupId: doc.groupId } : {}),
    deletedAt: doc.deletedAt,
    accountId: doc.accountId,
    amount,
    categoryId: doc.categoryId,
    kind: doc.transactionKind as FinanceTransactionKind,
    ...(doc.toAccountId ? { toAccountId: doc.toAccountId } : {}),
    ...(doc.loanId ? { loanId: doc.loanId } : {}),
    ...(doc.savingId ? { savingId: doc.savingId } : {}),
    ...(doc.splitGroupId ? { splitGroupId: doc.splitGroupId } : {}),
    ...(splitStatusValue ? { splitStatus: splitStatusValue } : {}),
    ...(typeof doc.externalRef === "string"
      ? { externalRef: doc.externalRef }
      : dataObj && typeof dataObj.externalRef === "string"
        ? { externalRef: dataObj.externalRef }
        : {}),
    ...(doc.tags ? { tags: doc.tags } : {}),
    ...(dataObj && Array.isArray(dataObj.participants)
      ? {
          participants: dataObj.participants as Array<{
            userId: Id<"users">;
            share: number;
          }>,
        }
      : {}),
    ...(dataObj && "receiptPath" in dataObj
      ? { receiptPath: dataObj.receiptPath as string | undefined }
      : {}),
  };

  return base;
}

function computeTransactionNetEffect(tx: FinanceTransactionData): number {
  if (tx.kind === "income") return tx.amount;
  if (tx.kind === "transfer") return 0;
  return -tx.amount;
}

// Invariant: amount is stored as an absolute positive value.
// Directionality is applied here based on kind and account role.
function applyTransactionToAccountBalance(tx: FinanceTransactionData, accountId: Id<"trackerItems">): number {
  if (tx.kind === "transfer") {
    if (tx.accountId === accountId) return -tx.amount;
    if (tx.toAccountId === accountId) return tx.amount;
    return 0;
  }

  if (tx.accountId !== accountId) return 0;
  return computeTransactionNetEffect(tx);
}

function getPlannedAmountForMonth(plan: FinancePlanData, monthKey: string): number {
  if (!planAppliesToMonth(plan, monthKey)) return 0;

  if (plan.frequency === "yearly" && plan.proration === "monthly") {
    return __testOnly_calculateYearlyProratedMonthlyAmount(plan);
  }

  return plan.amount;
}

function toMonthOrdinal(dayKey: string): number {
  ensureDayKey(dayKey);
  const year = Number.parseInt(dayKey.slice(0, 4), 10);
  const month = Number.parseInt(dayKey.slice(5, 7), 10);
  return year * 12 + (month - 1);
}

function countActiveMonthsInRange(startDate: string, endDate?: string): number {
  const start = toMonthOrdinal(startDate);
  const end = endDate ? toMonthOrdinal(endDate) : start + 11;
  return Math.max(end - start + 1, 1);
}

export function __testOnly_calculateYearlyProratedMonthlyAmount(
  plan: Pick<FinancePlanData, "amount" | "startDate" | "endDate">,
): number {
  const activeMonths = countActiveMonthsInRange(plan.startDate, plan.endDate);
  return plan.amount / activeMonths;
}

function planAppliesToMonth(plan: FinancePlanData, monthKey: string): boolean {
  const { year, month } = parseMonthKey(monthKey);
  const monthStart = `${year}-${pad(month)}-01`;
  const monthEnd = toDayKey(new Date(Date.UTC(year, month, 0)));

  if (plan.startDate > monthEnd) return false;
  if (plan.endDate && plan.endDate < monthStart) return false;

  if (plan.frequency === "monthly") return true;
  if (plan.frequency === "yearly") {
    if (plan.proration === "monthly") {
      return true;
    }
    return typeof plan.month === "number" && plan.month === month;
  }

  return true;
}

function groupTotalsByCategory(
  categories: Doc<"trackerItems">[],
  baseTotals: Map<Id<"trackerItems">, number>,
): {
  rows: Array<{
    categoryId: Id<"trackerItems">;
    parentId?: Id<"trackerItems">;
    name: string;
    type: FinanceCategoryType;
    total: number;
    isLeaf: boolean;
  }>;
} {
  const categoryMap = new Map<Id<"trackerItems">, Doc<"trackerItems">>();
  const childrenMap = new Map<Id<"trackerItems">, Id<"trackerItems">[]>();

  for (const category of categories) {
    categoryMap.set(category._id, category);
    const parentId = category.parentId;
    if (parentId) {
      const list = childrenMap.get(parentId) ?? [];
      list.push(category._id);
      childrenMap.set(parentId, list);
    }
  }

  const totals = new Map<Id<"trackerItems">, number>(baseTotals);

  const nodesByDepth = [...categories].sort((a, b) => {
    const depthOf = (item: Doc<"trackerItems">) => {
      let depth = 0;
      let current = item.parentId;
      while (current) {
        depth += 1;
        current = categoryMap.get(current)?.parentId;
      }
      return depth;
    };
    return depthOf(b) - depthOf(a);
  });

  for (const node of nodesByDepth) {
    const parentId = node.parentId;
    if (!parentId) continue;
    const current = totals.get(parentId) ?? 0;
    totals.set(parentId, current + (totals.get(node._id) ?? 0));
  }

  const rows = categories.map((category) => {
    const data = readCategoryData(category);
    const isLeaf = (childrenMap.get(category._id) ?? []).length === 0;
    return {
      categoryId: category._id,
      ...(category.parentId ? { parentId: category.parentId } : {}),
      name: data.name,
      type: data.type,
      total: totals.get(category._id) ?? 0,
      isLeaf,
    };
  });

  rows.sort((a, b) => b.total - a.total);
  return { rows };
}

async function listScopedTrackerItems(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  trackerType: string,
  scopeArgs: ScopeArgs,
): Promise<Doc<"trackerItems">[]> {
  const normalizedScope = normalizeScopeArgs(scopeArgs);

  if (normalizedScope.scope === "personal") {
    const rows = await ctx.db
      .query("trackerItems")
      .withIndex("by_user_tracker_type", (q) => q.eq("userId", userId).eq("trackerType", trackerType))
      .take(MAX_SCOPED_QUERY_ROWS);
    return rows.filter((row) => !row.groupId);
  }

  if (normalizedScope.scope === "group") {
    await requireGroupMembership(ctx, userId, normalizedScope.groupId!, userGroupIds);
    return await ctx.db
      .query("trackerItems")
      .withIndex("by_group_tracker_type", (q) => q.eq("groupId", normalizedScope.groupId).eq("trackerType", trackerType))
      .take(MAX_SCOPED_QUERY_ROWS);
  }

  const personal = await ctx.db
    .query("trackerItems")
    .withIndex("by_user_tracker_type", (q) => q.eq("userId", userId).eq("trackerType", trackerType))
    .take(MAX_SCOPED_QUERY_ROWS);
  const grouped = await Promise.all(
    userGroupIds.map((groupId) =>
      ctx.db
        .query("trackerItems")
        .withIndex("by_group_tracker_type", (q) => q.eq("groupId", groupId).eq("trackerType", trackerType))
        .take(MAX_SCOPED_QUERY_ROWS),
    ),
  );
  return [...personal.filter((row) => !row.groupId), ...grouped.flat()];
}

async function listFinanceTransactionsInMonth(
  ctx: QueryCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  scopeArgs: ScopeArgs,
  monthKey: string,
): Promise<Array<FinanceTransactionData & { _id: Id<"trackerEvents">; occurredAt: number; dayKey: string; groupId?: Id<"finance_groups"> }>> {
  const normalizedScope = normalizeScopeArgs(scopeArgs);

  const { startMs, endMsExclusive } = getMonthRange(monthKey);
  let docs: Doc<"trackerEvents">[] = [];

  if (normalizedScope.scope === "personal") {
    const tracker = await getTrackerByType(ctx, userId, FINANCE_TRACKER_TYPES.transaction);
    if (!tracker) return [];
    docs = await ctx.db
      .query("trackerEvents")
      .withIndex("by_user_tracker_time", (q) =>
        q.eq("userId", userId).eq("trackerId", tracker._id).gte("occurredAt", startMs).lt("occurredAt", endMsExclusive),
      )
      .take(MAX_SCOPED_QUERY_ROWS);
  } else if (normalizedScope.scope === "group") {
    await requireGroupMembership(ctx, userId, normalizedScope.groupId!, userGroupIds);
    docs = await ctx.db
      .query("trackerEvents")
      .withIndex("by_group_tracker_time", (q) =>
        q
          .eq("groupId", normalizedScope.groupId)
          .eq("trackerType", FINANCE_TRACKER_TYPES.transaction)
          .gte("occurredAt", startMs)
          .lt("occurredAt", endMsExclusive),
      )
          .take(MAX_SCOPED_QUERY_ROWS);
  } else {
    const tracker = await getTrackerByType(ctx, userId, FINANCE_TRACKER_TYPES.transaction);
    const personal = tracker
      ? await ctx.db
          .query("trackerEvents")
          .withIndex("by_user_tracker_time", (q) =>
            q.eq("userId", userId).eq("trackerId", tracker._id).gte("occurredAt", startMs).lt("occurredAt", endMsExclusive),
          )
          .take(MAX_SCOPED_QUERY_ROWS)
      : [];

    const grouped = await Promise.all(
      userGroupIds.map((groupId) =>
        ctx.db
          .query("trackerEvents")
          .withIndex("by_group_tracker_time", (q) =>
            q
              .eq("groupId", groupId)
              .eq("trackerType", FINANCE_TRACKER_TYPES.transaction)
              .gte("occurredAt", startMs)
              .lt("occurredAt", endMsExclusive),
          )
              .take(MAX_SCOPED_QUERY_ROWS),
      ),
    );
    docs = [...personal, ...grouped.flat()];
  }

  return docs
    .map(coerceTransactionFromDoc)
    .filter((doc): doc is NonNullable<typeof doc> => doc !== null)
    .filter((doc) => !doc.deletedAt)
    .filter((doc) => matchesScope(doc.groupId, normalizedScope))
    .filter((doc) => !isDraftSplit(doc))
    .map(({ deletedAt: _deletedAt, ...rest }) => rest);
}

async function listAllFinanceTransactions(
  ctx: QueryCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  scopeArgs: ScopeArgs,
): Promise<Array<FinanceTransactionData & { _id: Id<"trackerEvents">; occurredAt: number; dayKey: string; groupId?: Id<"finance_groups"> }>> {
  const normalizedScope = normalizeScopeArgs(scopeArgs);

  const now = new Date();
  const startYear = now.getUTCFullYear() - MAX_MONTHLY_RANGE_YEARS;
  const startMs = Date.UTC(startYear, 0, 1, 0, 0, 0, 0);
  const endMsExclusive = Date.UTC(now.getUTCFullYear() + 1, now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0, 0);

  let docs: Doc<"trackerEvents">[] = [];
  if (normalizedScope.scope === "personal") {
    const tracker = await getTrackerByType(ctx, userId, FINANCE_TRACKER_TYPES.transaction);
    if (!tracker) return [];
    docs = await ctx.db
      .query("trackerEvents")
      .withIndex("by_user_tracker_time", (q) =>
        q.eq("userId", userId).eq("trackerId", tracker._id).gte("occurredAt", startMs).lt("occurredAt", endMsExclusive),
      )
      .take(MAX_SCOPED_QUERY_ROWS);
  } else if (normalizedScope.scope === "group") {
    await requireGroupMembership(ctx, userId, normalizedScope.groupId!, userGroupIds);
    docs = await ctx.db
      .query("trackerEvents")
      .withIndex("by_group_tracker_time", (q) =>
        q
          .eq("groupId", normalizedScope.groupId)
          .eq("trackerType", FINANCE_TRACKER_TYPES.transaction)
          .gte("occurredAt", startMs)
          .lt("occurredAt", endMsExclusive),
      )
          .take(MAX_SCOPED_QUERY_ROWS);
  } else {
    const tracker = await getTrackerByType(ctx, userId, FINANCE_TRACKER_TYPES.transaction);
    const personal = tracker
      ? await ctx.db
          .query("trackerEvents")
          .withIndex("by_user_tracker_time", (q) =>
            q.eq("userId", userId).eq("trackerId", tracker._id).gte("occurredAt", startMs).lt("occurredAt", endMsExclusive),
          )
          .take(MAX_SCOPED_QUERY_ROWS)
      : [];
    const grouped = await Promise.all(
      userGroupIds.map((groupId) =>
        ctx.db
          .query("trackerEvents")
          .withIndex("by_group_tracker_time", (q) =>
            q
              .eq("groupId", groupId)
              .eq("trackerType", FINANCE_TRACKER_TYPES.transaction)
              .gte("occurredAt", startMs)
              .lt("occurredAt", endMsExclusive),
          )
              .take(MAX_SCOPED_QUERY_ROWS),
      ),
    );
    docs = [...personal, ...grouped.flat()];
  }

  return docs
    .map(coerceTransactionFromDoc)
    .filter((doc): doc is NonNullable<typeof doc> => doc !== null)
    .filter((doc) => !doc.deletedAt)
    .filter((doc) => matchesScope(doc.groupId, normalizedScope))
    .filter((doc) => !isDraftSplit(doc))
    .map(({ deletedAt: _deletedAt, ...rest }) => rest);
}

export const bootstrapFinance = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await requireAuth(ctx);
    const createdTrackers: string[] = [];

    for (const [key, type] of Object.entries(FINANCE_TRACKER_TYPES)) {
      const existing = await getTrackerByType(ctx, userId, type);
      if (existing) continue;
      await ensureTrackerByType(ctx, userId, type, `Finance ${key}`);
      createdTrackers.push(type);
    }

    return {
      ok: true,
      createdTrackers,
    };
  },
});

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

export const migrateLegacyGroupMembers = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await requireAuth(ctx);
    const groups = await ctx.db
      .query("finance_groups")
      .withIndex("by_owner", (q) => q.eq("ownerId", userId))
      .take(MAX_SCOPED_QUERY_ROWS);

    let inserted = 0;
    for (const group of groups) {
      const existingRows = await listGroupMembers(ctx, group._id);
      const existingIds = new Set(existingRows.map((row) => row.userId));

      if (!existingIds.has(group.ownerId)) {
        await ctx.db.insert("finance_group_members", {
          groupId: group._id,
          userId: group.ownerId,
          role: "owner",
          createdAt: Date.now(),
        });
        existingIds.add(group.ownerId);
        inserted += 1;
      }

      const rawLegacyMembers = Reflect.get(group, "memberIds");
      if (!Array.isArray(rawLegacyMembers)) continue;

      for (const legacyUserId of rawLegacyMembers) {
        if (typeof legacyUserId !== "string") continue;
        const memberId = legacyUserId as Id<"users">;
        if (existingIds.has(memberId)) continue;
        await ctx.db.insert("finance_group_members", {
          groupId: group._id,
          userId: memberId,
          role: "member",
          createdAt: Date.now(),
        });
        existingIds.add(memberId);
        inserted += 1;
      }
    }

    return { ok: true, groupsProcessed: groups.length, inserted };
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
    const userId = await requireAuth(ctx);
    const [membershipRows, ownedRows] = await Promise.all([
      ctx.db
        .query("finance_group_members")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .take(MAX_SCOPED_QUERY_ROWS),
      ctx.db
        .query("finance_groups")
        .withIndex("by_owner", (q) => q.eq("ownerId", userId))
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

export const createAccount = mutation({
  args: {
    name: v.string(),
    type: v.union(v.literal("bank"), v.literal("cash"), v.literal("virtual")),
    currency: v.literal("EUR"),
    initialBalance: v.number(),
    groupId: v.optional(v.id("finance_groups")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    if (args.groupId) {
      await requireGroupMembership(ctx, userId, args.groupId, userGroupIds);
    }
    if (!ACCOUNT_TYPE_SET.has(args.type)) throw new Error("Tipo de cuenta invalido");

    const tracker = await ensureTrackerByType(ctx, userId, FINANCE_TRACKER_TYPES.account, "Finance Accounts");
    const now = Date.now();
    const data: FinanceAccountData = {
      name: normalizeName(args.name),
      type: args.type,
      currency: "EUR",
      initialBalance: args.initialBalance,
    };

    const id = await ctx.db.insert("trackerItems", {
      userId,
      groupId: args.groupId,
      trackerId: tracker._id,
      trackerType: FINANCE_TRACKER_TYPES.account,
      parentId: undefined,
      name: data.name,
      status: "active",
      attributes: data,
      tags: undefined,
      archivedAt: undefined,
      deletedAt: undefined,
      createdAt: now,
      updatedAt: now,
    });

    return { id };
  },
});

export const updateAccount = mutation({
  args: {
    accountId: v.id("trackerItems"),
    groupId: v.optional(v.id("finance_groups")),
    name: v.optional(v.string()),
    type: v.optional(v.union(v.literal("bank"), v.literal("cash"), v.literal("virtual"))),
    initialBalance: v.optional(v.number()),
    archived: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const account = await requireOwnedItem(ctx, userId, userGroupIds, args.accountId, FINANCE_TRACKER_TYPES.account);
    if (args.groupId !== undefined && args.groupId !== account.groupId) {
      throw new Error("No se permite mover cuentas entre scopes");
    }
    const current = readAccountData(account);

    const next: FinanceAccountData = {
      ...current,
      ...(args.name !== undefined ? { name: normalizeName(args.name) } : {}),
      ...(args.type !== undefined ? { type: args.type } : {}),
      ...(args.initialBalance !== undefined ? { initialBalance: args.initialBalance } : {}),
      currency: "EUR",
    };

    await ctx.db.patch(account._id, {
      name: next.name,
      status: args.archived ? "archived" : "active",
      archivedAt: args.archived ? Date.now() : undefined,
      attributes: next,
      updatedAt: Date.now(),
    });

    return { ok: true };
  },
});

export const createCategory = mutation({
  args: {
    name: v.string(),
    type: v.union(v.literal("income"), v.literal("expense"), v.literal("saving"), v.literal("loan")),
    groupId: v.optional(v.id("finance_groups")),
    parentId: v.optional(v.id("trackerItems")),
    color: v.optional(v.string()),
    icon: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    if (args.groupId) {
      await requireGroupMembership(ctx, userId, args.groupId, userGroupIds);
    }
    if (!CATEGORY_TYPE_SET.has(args.type)) throw new Error("Tipo de categoria invalido");

    if (args.parentId) {
      const parent = await requireOwnedItem(ctx, userId, userGroupIds, args.parentId, FINANCE_TRACKER_TYPES.category);
      assertSameScope("La categoria padre", args.groupId, parent.groupId);
      const parentData = readCategoryData(parent);
      if (parentData.type !== args.type) {
        throw new Error("La categoria hija debe tener el mismo tipo que el padre");
      }
    }

    const tracker = await ensureTrackerByType(ctx, userId, FINANCE_TRACKER_TYPES.category, "Finance Categories");
    const now = Date.now();

    const data: FinanceCategoryData = {
      name: normalizeName(args.name),
      type: args.type,
      ...(args.parentId ? { parentId: args.parentId } : {}),
      ...(args.color?.trim() ? { color: args.color.trim() } : {}),
      ...(args.icon?.trim() ? { icon: args.icon.trim() } : {}),
    };

    const id = await ctx.db.insert("trackerItems", {
      userId,
      groupId: args.groupId,
      trackerId: tracker._id,
      trackerType: FINANCE_TRACKER_TYPES.category,
      parentId: args.parentId,
      name: data.name,
      status: "active",
      attributes: data,
      tags: undefined,
      archivedAt: undefined,
      deletedAt: undefined,
      createdAt: now,
      updatedAt: now,
    });

    return { id };
  },
});

export const updateCategory = mutation({
  args: {
    categoryId: v.id("trackerItems"),
    groupId: v.optional(v.id("finance_groups")),
    name: v.optional(v.string()),
    type: v.optional(v.union(v.literal("income"), v.literal("expense"), v.literal("saving"), v.literal("loan"))),
    parentId: v.optional(v.union(v.id("trackerItems"), v.null())),
    color: v.optional(v.union(v.string(), v.null())),
    icon: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const category = await requireOwnedItem(ctx, userId, userGroupIds, args.categoryId, FINANCE_TRACKER_TYPES.category);
    if (args.groupId !== undefined && args.groupId !== category.groupId) {
      throw new Error("No se permite mover categorias entre scopes");
    }
    const current = readCategoryData(category);
    const nextType = args.type ?? current.type;

    if (args.type !== undefined && args.type !== current.type) {
      const txDocs = category.groupId
        ? await ctx.db
            .query("trackerEvents")
            .withIndex("by_group_tracker_time", (q) =>
              q.eq("groupId", category.groupId).eq("trackerType", FINANCE_TRACKER_TYPES.transaction),
            )
            .take(MAX_SCOPED_QUERY_ROWS)
        : (() => {
            return getTrackerByType(ctx, userId, FINANCE_TRACKER_TYPES.transaction).then(async (txTracker) => {
              if (!txTracker) return [] as Doc<"trackerEvents">[];
              return await ctx.db
                .query("trackerEvents")
                .withIndex("by_user_tracker_time", (q) => q.eq("userId", userId).eq("trackerId", txTracker._id))
                .take(MAX_SCOPED_QUERY_ROWS);
            });
          })();

      for (const tx of await txDocs) {
        if (tx.deletedAt) continue;
        if (tx.categoryId === args.categoryId) {
          throw new Error("Cannot change category type while transactions are assigned to it");
        }
      }
    }

    let nextParentId: Id<"trackerItems"> | undefined = category.parentId;
    if (args.parentId !== undefined) {
      if (args.parentId === null) {
        nextParentId = undefined;
      } else {
        if (args.parentId === category._id) {
          throw new Error("Una categoria no puede ser su propio padre");
        }
        const parent = await requireOwnedItem(ctx, userId, userGroupIds, args.parentId, FINANCE_TRACKER_TYPES.category);
        assertSameScope("La categoria padre", category.groupId, parent.groupId);
        const parentData = readCategoryData(parent);
        if (parentData.type !== nextType) {
          throw new Error("La categoria hija debe tener el mismo tipo que el padre");
        }
        nextParentId = args.parentId;
      }
    }

    const data: FinanceCategoryData = {
      ...current,
      ...(args.name !== undefined ? { name: normalizeName(args.name) } : {}),
      type: nextType,
      ...(nextParentId ? { parentId: nextParentId } : {}),
      ...(args.color === undefined ? (current.color ? { color: current.color } : {}) : args.color ? { color: args.color } : {}),
      ...(args.icon === undefined ? (current.icon ? { icon: current.icon } : {}) : args.icon ? { icon: args.icon } : {}),
    };

    await ctx.db.patch(category._id, {
      name: data.name,
      parentId: nextParentId,
      attributes: data,
      updatedAt: Date.now(),
    });

    return { ok: true };
  },
});

export const createPlanEntry = mutation({
  args: {
    type: v.union(v.literal("income"), v.literal("expense"), v.literal("saving"), v.literal("loan_payment")),
    groupId: v.optional(v.id("finance_groups")),
    categoryId: v.id("trackerItems"),
    amount: v.number(),
    frequency: v.union(v.literal("monthly"), v.literal("yearly"), v.literal("custom")),
    month: v.optional(v.number()),
    startDate: v.string(),
    endDate: v.optional(v.string()),
    proration: v.optional(v.union(v.literal("none"), v.literal("monthly"))),
    variability: v.union(v.literal("fixed"), v.literal("variable")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    if (args.groupId) {
      await requireGroupMembership(ctx, userId, args.groupId, userGroupIds);
    }

    if (!PLAN_TYPE_SET.has(args.type)) throw new Error("Tipo de plan invalido");
    if (!PLAN_FREQUENCY_SET.has(args.frequency)) throw new Error("Frecuencia invalida");
    if (!PLAN_VARIABILITY_SET.has(args.variability)) throw new Error("Variabilidad invalida");
    if (args.proration !== undefined && !PLAN_PRORATION_SET.has(args.proration)) {
      throw new Error("Prorrateo invalido");
    }
    if (!(args.amount > 0)) throw new Error("El importe del plan debe ser positivo");

    if (args.frequency === "yearly") {
      if (typeof args.month !== "number" || args.month < 1 || args.month > 12) {
        throw new Error("El campo month es obligatorio para planes anuales");
      }
    }

    ensureDateWindow(args.startDate, args.endDate);

    const category = await ensureCategoryLeaf(ctx, userId, userGroupIds, args.categoryId);
    assertSameScope("La categoria del plan", args.groupId, category.groupId);
    const categoryData = readCategoryData(category);
    if (categoryData.type === "loan" && args.type !== "loan_payment") {
      throw new Error("Categorias de prestamo solo admiten planes de pago");
    }

    const tracker = await ensureTrackerByType(ctx, userId, FINANCE_TRACKER_TYPES.plan, "Finance Planning");
    const now = Date.now();

    const data: FinancePlanData = {
      type: args.type,
      categoryId: args.categoryId,
      amount: args.amount,
      frequency: args.frequency,
      ...(args.frequency === "yearly" ? { month: args.month } : {}),
      startDate: args.startDate,
      ...(args.endDate ? { endDate: args.endDate } : {}),
      proration: args.proration ?? "none",
      variability: args.variability,
    };

    const id = await ctx.db.insert("trackerItems", {
      userId,
      groupId: args.groupId,
      trackerId: tracker._id,
      trackerType: FINANCE_TRACKER_TYPES.plan,
      parentId: undefined,
      name: `${args.type}:${args.categoryId}`,
      status: "active",
      attributes: data,
      tags: undefined,
      archivedAt: undefined,
      deletedAt: undefined,
      createdAt: now,
      updatedAt: now,
    });

    return { id };
  },
});

export const createLoan = mutation({
  args: {
    name: v.string(),
    groupId: v.optional(v.id("finance_groups")),
    principal: v.number(),
    interestRate: v.number(),
    termMonths: v.number(),
    startDate: v.string(),
    type: v.union(v.literal("external"), v.literal("internal")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    if (args.groupId) {
      await requireGroupMembership(ctx, userId, args.groupId, userGroupIds);
    }
    if (!(args.principal > 0)) throw new Error("Principal invalido");
    if (!(args.termMonths > 0)) throw new Error("Plazo invalido");
    if (!LOAN_TYPE_SET.has(args.type)) throw new Error("Tipo de prestamo invalido");
    ensureDayKey(args.startDate);

    const tracker = await ensureTrackerByType(ctx, userId, FINANCE_TRACKER_TYPES.loan, "Finance Loans");
    const data: FinanceLoanData = {
      name: normalizeName(args.name),
      principal: args.principal,
      interestRate: args.interestRate,
      termMonths: Math.round(args.termMonths),
      startDate: args.startDate,
      type: args.type,
    };

    const now = Date.now();
    const id = await ctx.db.insert("trackerItems", {
      userId,
      groupId: args.groupId,
      trackerId: tracker._id,
      trackerType: FINANCE_TRACKER_TYPES.loan,
      parentId: undefined,
      name: data.name,
      status: "active",
      attributes: data,
      tags: undefined,
      archivedAt: undefined,
      deletedAt: undefined,
      createdAt: now,
      updatedAt: now,
    });

    return { id };
  },
});

export const createSavingGoal = mutation({
  args: {
    name: v.string(),
    groupId: v.optional(v.id("finance_groups")),
    targetAmount: v.number(),
    targetDate: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    if (args.groupId) {
      await requireGroupMembership(ctx, userId, args.groupId, userGroupIds);
    }
    if (!(args.targetAmount > 0)) throw new Error("Objetivo invalido");
    if (args.targetDate) ensureDayKey(args.targetDate);

    const tracker = await ensureTrackerByType(ctx, userId, FINANCE_TRACKER_TYPES.saving, "Finance Savings");
    const data: FinanceSavingData = {
      name: normalizeName(args.name),
      targetAmount: args.targetAmount,
      ...(args.targetDate ? { targetDate: args.targetDate } : {}),
    };

    const now = Date.now();
    const id = await ctx.db.insert("trackerItems", {
      userId,
      groupId: args.groupId,
      trackerId: tracker._id,
      trackerType: FINANCE_TRACKER_TYPES.saving,
      parentId: undefined,
      name: data.name,
      status: "active",
      attributes: data,
      tags: undefined,
      archivedAt: undefined,
      deletedAt: undefined,
      createdAt: now,
      updatedAt: now,
    });

    return { id };
  },
});

export const createTransaction = mutation({
  args: {
    dayKey: v.string(),
    groupId: v.optional(v.id("finance_groups")),
    occurredAt: v.optional(v.number()),
    accountId: v.id("trackerItems"),
    amount: v.number(),
    categoryId: v.id("trackerItems"),
    kind: v.union(
      v.literal("income"),
      v.literal("expense"),
      v.literal("transfer"),
      v.literal("loan_payment"),
      v.literal("saving"),
    ),
    toAccountId: v.optional(v.id("trackerItems")),
    loanId: v.optional(v.id("trackerItems")),
    savingId: v.optional(v.id("trackerItems")),
    splitGroupId: v.optional(v.string()),
    splitExpectedTotal: v.optional(v.number()),
    splitFinalize: v.optional(v.boolean()),
    participants: v.optional(v.array(v.object({ userId: v.id("users"), share: v.number() }))),
    externalRef: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
    receiptPath: v.optional(v.string()),
    source: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const scopeGroup = args.groupId
      ? await requireGroupMembership(ctx, userId, args.groupId, userGroupIds)
      : null;
    if (!TRANSACTION_KIND_SET.has(args.kind)) throw new Error("Tipo de transaccion invalido");
    ensureDayKey(args.dayKey);
    if (!(args.amount > 0)) throw new Error("El importe debe ser mayor que cero");
    const normalizedParticipants = normalizeParticipants(args.participants);
    await validateParticipants(ctx, normalizedParticipants, args.amount, scopeGroup);

    const account = await requireOwnedItem(ctx, userId, userGroupIds, args.accountId, FINANCE_TRACKER_TYPES.account);
    assertSameScope("La cuenta", args.groupId, account.groupId);
    const category = await ensureCategoryLeaf(ctx, userId, userGroupIds, args.categoryId);
    assertSameScope("La categoria", args.groupId, category.groupId);
    const categoryData = readCategoryData(category);
    assertTransactionCategoryCompatibility(args.kind, categoryData.type);

    if (args.kind === "transfer") {
      if (!args.toAccountId) throw new Error("Las transferencias requieren toAccountId");
      if (args.toAccountId === args.accountId) throw new Error("Las transferencias deben mover saldo entre cuentas distintas");
      if (args.splitGroupId) {
        throw new Error("Las transferencias no pueden pertenecer a un splitGroupId");
      }
      const toAccount = await requireOwnedItem(ctx, userId, userGroupIds, args.toAccountId, FINANCE_TRACKER_TYPES.account);
      assertSameScope("La cuenta destino", args.groupId, toAccount.groupId);
    }

    if (args.kind === "loan_payment") {
      if (!args.loanId) throw new Error("Los pagos de prestamo requieren loanId");
      const loan = await requireOwnedItem(ctx, userId, userGroupIds, args.loanId, FINANCE_TRACKER_TYPES.loan);
      assertSameScope("El prestamo", args.groupId, loan.groupId);
    }

    if (args.kind === "saving") {
      if (!args.savingId) throw new Error("Los aportes de ahorro requieren savingId");
      const saving = await requireOwnedItem(ctx, userId, userGroupIds, args.savingId, FINANCE_TRACKER_TYPES.saving);
      assertSameScope("La meta de ahorro", args.groupId, saving.groupId);
    }

    const transactionTracker = await ensureTrackerByType(ctx, userId, FINANCE_TRACKER_TYPES.transaction, "Finance Transactions");
    let splitStatus: FinanceSplitStatus | undefined;

    if (args.splitGroupId) {
      splitStatus = args.splitFinalize ? "final" : "draft";
      const existingSplit = args.groupId
        ? await ctx.db
            .query("trackerEvents")
            .withIndex("by_group_splitGroup", (q) => q.eq("groupId", args.groupId).eq("splitGroupId", args.splitGroupId))
          .take(MAX_SCOPED_QUERY_ROWS)
        : await ctx.db
            .query("trackerEvents")
            .withIndex("by_user_splitGroup", (q) => q.eq("userId", userId).eq("splitGroupId", args.splitGroupId))
          .take(MAX_SCOPED_QUERY_ROWS);

      const splitEvents = existingSplit
        .map(coerceTransactionFromDoc)
        .filter((row): row is NonNullable<typeof row> => row !== null)
        .filter((row) => !row.deletedAt);

      if (splitEvents.some((row) => row.groupId !== args.groupId)) {
        throw new Error("Todas las entradas del split deben compartir groupId");
      }

      const hasDraft = splitEvents.some((row) => row.splitStatus === "draft");
      const hasFinal = splitEvents.some((row) => row.splitStatus === "final");

      if (hasDraft && hasFinal) {
        throw new Error("El grupo split no puede mezclar entradas draft y final");
      }

      if (hasFinal) {
        throw new Error("El grupo split ya esta finalizado");
      }

      if (splitEvents.some((item) => item.kind !== args.kind)) {
        throw new Error("Un grupo de split no puede mezclar tipos de transaccion");
      }

      const partial = splitEvents.reduce((sum, item) => sum + item.amount, 0);
      const nextTotal = partial + args.amount;

      if (args.splitFinalize && typeof args.splitExpectedTotal !== "number") {
        throw new Error("splitExpectedTotal es obligatorio al finalizar un split");
      }

      if (typeof args.splitExpectedTotal === "number") {
        if (nextTotal - args.splitExpectedTotal > 0.0001) {
          throw new Error("El split excede el total esperado");
        }

        if (args.splitFinalize && Math.abs(nextTotal - args.splitExpectedTotal) > 0.0001) {
          throw new Error("El split final debe cerrar exactamente el total esperado");
        }
      }
    } else {
      splitStatus = undefined;
    }

    const now = Date.now();
    const occurredAt = args.occurredAt ?? Math.max(dayKeyToUtcMs(args.dayKey), now);

    const txData: FinanceTransactionData = {
      accountId: args.accountId,
      amount: args.amount,
      categoryId: args.categoryId,
      kind: args.kind,
      ...(args.toAccountId ? { toAccountId: args.toAccountId } : {}),
      ...(args.loanId ? { loanId: args.loanId } : {}),
      ...(args.savingId ? { savingId: args.savingId } : {}),
      ...(args.splitGroupId ? { splitGroupId: args.splitGroupId } : {}),
      ...(splitStatus ? { splitStatus } : {}),
      ...(normalizedParticipants ? { participants: normalizedParticipants } : {}),
      ...(normalizeExternalRef(args.externalRef) ? { externalRef: normalizeExternalRef(args.externalRef) } : {}),
      ...(sanitizeTags(args.tags) ? { tags: sanitizeTags(args.tags) } : {}),
      ...(args.receiptPath?.trim() ? { receiptPath: args.receiptPath.trim() } : {}),
    };

    const eventId = await ctx.db.insert("trackerEvents", {
      userId,
      groupId: args.groupId,
      trackerId: transactionTracker._id,
      trackerType: FINANCE_TRACKER_TYPES.transaction,
      occurredAt,
      dayKey: args.dayKey,
      accountId: txData.accountId,
      categoryId: txData.categoryId,
      toAccountId: txData.toAccountId,
      loanId: txData.loanId,
      savingId: txData.savingId,
      transactionKind: txData.kind,
      amount: txData.amount,
      splitGroupId: txData.splitGroupId,
      splitStatus: txData.splitStatus,
      externalRef: txData.externalRef,
      parentEventId: undefined,
      cycleDay: undefined,
      cycleLength: undefined,
      data: txData,
      source: args.source?.trim() || "manual",
      tags: txData.tags,
      deletedAt: undefined,
      createdAt: now,
      updatedAt: now,
    });

    if (args.splitFinalize && args.splitGroupId) {
      // Re-read and re-validate inside the finalization transaction body to
      // make concurrent finalization intent explicit.
      const latestSplitDocs = args.groupId
        ? await ctx.db
            .query("trackerEvents")
            .withIndex("by_group_splitGroup", (q) => q.eq("groupId", args.groupId).eq("splitGroupId", args.splitGroupId!))
          .take(MAX_SCOPED_QUERY_ROWS)
        : await ctx.db
            .query("trackerEvents")
            .withIndex("by_user_splitGroup", (q) => q.eq("userId", userId).eq("splitGroupId", args.splitGroupId!))
          .take(MAX_SCOPED_QUERY_ROWS);

      const latestRows = latestSplitDocs
        .map(coerceTransactionFromDoc)
        .filter((row): row is NonNullable<typeof row> => row !== null)
        .filter((row) => !row.deletedAt);

      if (latestRows.some((row) => row.splitStatus === "final")) {
        throw new Error("El grupo split ya esta finalizado");
      }

      if (typeof args.splitExpectedTotal !== "number") {
        throw new Error("splitExpectedTotal es obligatorio al finalizar un split");
      }

      const latestTotal = latestRows.reduce((sum, row) => sum + row.amount, 0);
      if (Math.abs(latestTotal - args.splitExpectedTotal) > 0.0001) {
        throw new Error("El split final debe cerrar exactamente el total esperado");
      }

      for (const groupedDoc of latestSplitDocs) {
        if (groupedDoc.deletedAt) continue;

        const groupedData =
          groupedDoc.data && typeof groupedDoc.data === "object"
            ? (groupedDoc.data as Record<string, unknown>)
            : {};

        await ctx.db.patch(groupedDoc._id, {
          splitStatus: "final",
          data: { ...groupedData, splitStatus: "final" },
          updatedAt: now,
        });
      }
    }

    await ctx.db.patch(account._id, {
      updatedAt: now,
    });

    await ctx.db.patch(transactionTracker._id, {
      lastEventAt: occurredAt,
    });

    return { id: eventId };
  },
});

export const updateTransaction = mutation({
  args: {
    transactionId: v.id("trackerEvents"),
    groupId: v.optional(v.id("finance_groups")),
    dayKey: v.optional(v.string()),
    occurredAt: v.optional(v.number()),
    accountId: v.optional(v.id("trackerItems")),
    amount: v.optional(v.number()),
    categoryId: v.optional(v.id("trackerItems")),
    kind: v.optional(
      v.union(
        v.literal("income"),
        v.literal("expense"),
        v.literal("transfer"),
        v.literal("loan_payment"),
        v.literal("saving"),
      ),
    ),
    toAccountId: v.optional(v.union(v.id("trackerItems"), v.null())),
    loanId: v.optional(v.union(v.id("trackerItems"), v.null())),
    savingId: v.optional(v.union(v.id("trackerItems"), v.null())),
    splitGroupId: v.optional(v.union(v.string(), v.null())),
    participants: v.optional(v.union(v.array(v.object({ userId: v.id("users"), share: v.number() })), v.null())),
    externalRef: v.optional(v.union(v.string(), v.null())),
    tags: v.optional(v.array(v.string())),
    receiptPath: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const current = await ctx.db.get(args.transactionId);
    if (!current || current.deletedAt) throw new Error("Transaccion no encontrada");
    assertUserHasAccess(current, userId, userGroupIds);

    const tx = coerceTransactionFromDoc(current);
    if (!tx) throw new Error("Evento no es una transaccion financiera valida");

    const nextGroupId = args.groupId ?? current.groupId;
    if (args.groupId !== undefined && args.groupId !== current.groupId) {
      throw new Error("No se permite mover transacciones entre scopes");
    }

    const nextGroup = nextGroupId
      ? await requireGroupMembership(ctx, userId, nextGroupId, userGroupIds)
      : null;

    const nextSplitGroupId = args.splitGroupId === null ? undefined : args.splitGroupId ?? tx.splitGroupId;
    const nextSplitStatus: FinanceSplitStatus | undefined = nextSplitGroupId
      ? tx.splitGroupId === nextSplitGroupId
        ? tx.splitStatus ?? "draft"
        : "draft"
      : undefined;

    const next: FinanceTransactionData = {
      accountId: args.accountId ?? tx.accountId,
      amount: args.amount ?? tx.amount,
      categoryId: args.categoryId ?? tx.categoryId,
      kind: args.kind ?? tx.kind,
      ...(args.toAccountId === null
        ? {}
        : { toAccountId: args.toAccountId ?? tx.toAccountId }),
      ...(args.loanId === null
        ? {}
        : { loanId: args.loanId ?? tx.loanId }),
      ...(args.savingId === null
        ? {}
        : { savingId: args.savingId ?? tx.savingId }),
      ...(nextSplitGroupId ? { splitGroupId: nextSplitGroupId } : {}),
      ...(nextSplitStatus ? { splitStatus: nextSplitStatus } : {}),
      ...(args.participants === null
        ? {}
        : {
            participants:
              args.participants !== undefined
                ? normalizeParticipants(args.participants)
                : tx.participants,
          }),
      ...(args.externalRef === null
        ? {}
        : { externalRef: args.externalRef !== undefined ? normalizeExternalRef(args.externalRef) : tx.externalRef }),
      ...(args.tags ? { tags: sanitizeTags(args.tags) } : tx.tags ? { tags: tx.tags } : {}),
      ...(args.receiptPath === null
        ? {}
        : { receiptPath: args.receiptPath ?? tx.receiptPath }),
    };

    if (!(next.amount > 0)) throw new Error("El importe debe ser mayor que cero");
    await validateParticipants(ctx, next.participants, next.amount, nextGroup);

    if (args.dayKey !== undefined) ensureDayKey(args.dayKey);

    const account = await requireOwnedItem(ctx, userId, userGroupIds, next.accountId, FINANCE_TRACKER_TYPES.account);
    assertSameScope("La cuenta", nextGroupId, account.groupId);
    const category = await ensureCategoryLeaf(ctx, userId, userGroupIds, next.categoryId);
    assertSameScope("La categoria", nextGroupId, category.groupId);
    const categoryData = readCategoryData(category);
    assertTransactionCategoryCompatibility(next.kind, categoryData.type);

    if (next.kind === "transfer") {
      if (!next.toAccountId) throw new Error("Las transferencias requieren toAccountId");
      if (next.toAccountId === next.accountId) {
        throw new Error("Las transferencias deben mover saldo entre cuentas distintas");
      }
      if (next.splitGroupId) {
        throw new Error("Las transferencias no pueden pertenecer a un splitGroupId");
      }
      const toAccount = await requireOwnedItem(ctx, userId, userGroupIds, next.toAccountId, FINANCE_TRACKER_TYPES.account);
      assertSameScope("La cuenta destino", nextGroupId, toAccount.groupId);
    }

    if (next.kind === "loan_payment") {
      if (!next.loanId) throw new Error("Los pagos de prestamo requieren loanId");
      const loan = await requireOwnedItem(ctx, userId, userGroupIds, next.loanId, FINANCE_TRACKER_TYPES.loan);
      assertSameScope("El prestamo", nextGroupId, loan.groupId);
    }

    if (next.kind === "saving") {
      if (!next.savingId) throw new Error("Los aportes de ahorro requieren savingId");
      const saving = await requireOwnedItem(ctx, userId, userGroupIds, next.savingId, FINANCE_TRACKER_TYPES.saving);
      assertSameScope("La meta de ahorro", nextGroupId, saving.groupId);
    }

    if (next.splitGroupId) {
      const groupedDocs = nextGroupId
        ? await ctx.db
            .query("trackerEvents")
            .withIndex("by_group_splitGroup", (q) => q.eq("groupId", nextGroupId).eq("splitGroupId", next.splitGroupId!))
          .take(MAX_SCOPED_QUERY_ROWS)
        : await ctx.db
            .query("trackerEvents")
            .withIndex("by_user_splitGroup", (q) => q.eq("userId", userId).eq("splitGroupId", next.splitGroupId!))
          .take(MAX_SCOPED_QUERY_ROWS);

      const groupedRows = groupedDocs
        .map(coerceTransactionFromDoc)
        .filter((row): row is NonNullable<typeof row> => row !== null)
        .filter((row) => !row.deletedAt)
        .map((row) => {
          if (row._id !== args.transactionId) return row;
          return {
            ...row,
            kind: next.kind,
            splitGroupId: next.splitGroupId,
            splitStatus: next.splitStatus,
          };
        });

      const hasDraft = groupedRows.some((row) => row.splitStatus === "draft");
      const hasFinal = groupedRows.some((row) => row.splitStatus === "final");

      if (hasDraft && hasFinal) {
        throw new Error("El grupo split no puede mezclar entradas draft y final");
      }

      if (hasFinal) {
        throw new Error("No se puede editar un grupo split finalizado");
      }

      if (groupedRows.some((row) => row.kind !== next.kind)) {
        throw new Error("Un grupo split no puede mezclar tipos de transaccion");
      }

      if (groupedRows.some((row) => row.groupId !== nextGroupId)) {
        throw new Error("Todas las entradas del split deben compartir groupId");
      }
    }

    await ctx.db.patch(args.transactionId, {
      dayKey: args.dayKey ?? current.dayKey,
      occurredAt: args.occurredAt ?? current.occurredAt,
      accountId: next.accountId,
      categoryId: next.categoryId,
      toAccountId: next.kind === "transfer" ? next.toAccountId : undefined,
      loanId: next.kind === "loan_payment" ? next.loanId : undefined,
      savingId: next.kind === "saving" ? next.savingId : undefined,
      transactionKind: next.kind,
      amount: next.amount,
      splitGroupId: next.splitGroupId,
      splitStatus: next.splitStatus,
      externalRef: next.externalRef,
      tags: next.tags,
      data: next,
      updatedAt: Date.now(),
    });

    return { ok: true };
  },
});

export const softDeleteTransaction = mutation({
  args: { transactionId: v.id("trackerEvents") },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const tx = await ctx.db.get(args.transactionId);
    if (!tx) throw new Error("Transaccion no encontrada");
    assertUserHasAccess(tx, userId, userGroupIds);

    await ctx.db.patch(tx._id, {
      deletedAt: Date.now(),
      updatedAt: Date.now(),
    });

    return { ok: true };
  },
});

export const listAccounts = query({
  args: {
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all")),
    groupId: v.optional(v.id("finance_groups")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const accounts = await listScopedTrackerItems(ctx, userId, userGroupIds, FINANCE_TRACKER_TYPES.account, {
      scope: args.scope,
      groupId: args.groupId,
    });

    return accounts
      .filter((item) => !item.deletedAt)
      .map((item) => ({
        id: item._id,
        groupId: item.groupId,
        archivedAt: item.archivedAt,
        ...readAccountData(item),
      }));
  },
});

export const listCategories = query({
  args: {
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all")),
    groupId: v.optional(v.id("finance_groups")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const scopeArgs = { scope: args.scope as FinanceScope, groupId: args.groupId };
    const categories = await getFinanceCategories(ctx, userId, userGroupIds, scopeArgs);
    const childrenCountByParent = new Map<Id<"trackerItems">, number>();

    for (const category of categories) {
      if (!category.parentId) continue;
      const current = childrenCountByParent.get(category.parentId) ?? 0;
      childrenCountByParent.set(category.parentId, current + 1);
    }

    return categories.map((category) => {
      const data = readCategoryData(category);
      return {
        id: category._id,
        name: data.name,
        type: data.type,
        groupId: category.groupId,
        parentId: category.parentId,
        color: data.color,
        icon: data.icon,
        isLeaf: (childrenCountByParent.get(category._id) ?? 0) === 0,
      };
    });
  },
});

export const listTransactions = query({
  args: {
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all")),
    groupId: v.optional(v.id("finance_groups")),
    monthKey: v.optional(v.string()),
    accountId: v.optional(v.id("trackerItems")),
    categoryId: v.optional(v.id("trackerItems")),
    kind: v.optional(
      v.union(
        v.literal("income"),
        v.literal("expense"),
        v.literal("transfer"),
        v.literal("loan_payment"),
        v.literal("saving"),
      ),
    ),
    splitGroupId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const scopeArgs = normalizeScopeArgs({ scope: args.scope as FinanceScope, groupId: args.groupId });

    if (scopeArgs.scope === "group") {
      await requireGroupMembership(ctx, userId, scopeArgs.groupId!, userGroupIds);
    }

    const tracker = await getTrackerByType(ctx, userId, FINANCE_TRACKER_TYPES.transaction);

    let docs: Doc<"trackerEvents">[] = [];

    if (args.splitGroupId) {
      if (scopeArgs.scope === "group") {
        docs = await ctx.db
          .query("trackerEvents")
          .withIndex("by_group_splitGroup", (q) => q.eq("groupId", scopeArgs.groupId).eq("splitGroupId", args.splitGroupId))
          .take(MAX_SCOPED_QUERY_ROWS);
      } else if (scopeArgs.scope === "personal") {
        docs = await ctx.db
          .query("trackerEvents")
          .withIndex("by_user_splitGroup", (q) => q.eq("userId", userId).eq("splitGroupId", args.splitGroupId))
          .take(MAX_SCOPED_QUERY_ROWS);
      } else {
        const personal = await ctx.db
          .query("trackerEvents")
          .withIndex("by_user_splitGroup", (q) => q.eq("userId", userId).eq("splitGroupId", args.splitGroupId))
          .take(MAX_SCOPED_QUERY_ROWS);
        const grouped = await Promise.all(
          userGroupIds.map((groupId) =>
            ctx.db
              .query("trackerEvents")
              .withIndex("by_group_splitGroup", (q) => q.eq("groupId", groupId).eq("splitGroupId", args.splitGroupId))
              .take(MAX_SCOPED_QUERY_ROWS),
          ),
        );
        docs = [...personal, ...grouped.flat()];
      }
    } else if (args.accountId && args.monthKey) {
      const { startMs, endMsExclusive } = getMonthRange(args.monthKey);
      if (scopeArgs.scope === "group") {
        docs = await ctx.db
          .query("trackerEvents")
          .withIndex("by_group_account_time", (q) =>
            q.eq("groupId", scopeArgs.groupId).eq("accountId", args.accountId).gte("occurredAt", startMs).lt("occurredAt", endMsExclusive),
          )
          .take(MAX_SCOPED_QUERY_ROWS);
      } else if (scopeArgs.scope === "all") {
        const personal = await ctx.db
          .query("trackerEvents")
          .withIndex("by_user_account_time", (q) =>
            q.eq("userId", userId).eq("accountId", args.accountId).gte("occurredAt", startMs).lt("occurredAt", endMsExclusive),
          )
          .take(MAX_SCOPED_QUERY_ROWS);
        const grouped = await Promise.all(
          userGroupIds.map((groupId) =>
            ctx.db
              .query("trackerEvents")
              .withIndex("by_group_account_time", (q) =>
                q.eq("groupId", groupId).eq("accountId", args.accountId).gte("occurredAt", startMs).lt("occurredAt", endMsExclusive),
              )
              .take(MAX_SCOPED_QUERY_ROWS),
          ),
        );
        docs = [...personal, ...grouped.flat()];
      } else {
        docs = await ctx.db
          .query("trackerEvents")
          .withIndex("by_user_account_time", (q) =>
            q.eq("userId", userId).eq("accountId", args.accountId).gte("occurredAt", startMs).lt("occurredAt", endMsExclusive),
          )
          .take(MAX_SCOPED_QUERY_ROWS);
      }
    } else if (args.monthKey) {
      const { startMs, endMsExclusive } = getMonthRange(args.monthKey);
      if (scopeArgs.scope === "group") {
        docs = await ctx.db
          .query("trackerEvents")
          .withIndex("by_group_tracker_time", (q) =>
            q
              .eq("groupId", scopeArgs.groupId)
              .eq("trackerType", FINANCE_TRACKER_TYPES.transaction)
              .gte("occurredAt", startMs)
              .lt("occurredAt", endMsExclusive),
          )
          .take(MAX_SCOPED_QUERY_ROWS);
      } else if (scopeArgs.scope === "personal") {
        if (!tracker) return [];
        docs = await ctx.db
          .query("trackerEvents")
          .withIndex("by_user_tracker_time", (q) =>
            q.eq("userId", userId).eq("trackerId", tracker._id).gte("occurredAt", startMs).lt("occurredAt", endMsExclusive),
          )
          .take(MAX_SCOPED_QUERY_ROWS);
      } else {
        const personal = tracker
          ? await ctx.db
              .query("trackerEvents")
              .withIndex("by_user_tracker_time", (q) =>
                q.eq("userId", userId).eq("trackerId", tracker._id).gte("occurredAt", startMs).lt("occurredAt", endMsExclusive),
              )
              .take(MAX_SCOPED_QUERY_ROWS)
          : [];
        const grouped = await Promise.all(
          userGroupIds.map((groupId) =>
            ctx.db
              .query("trackerEvents")
              .withIndex("by_group_tracker_time", (q) =>
                q
                  .eq("groupId", groupId)
                  .eq("trackerType", FINANCE_TRACKER_TYPES.transaction)
                  .gte("occurredAt", startMs)
                  .lt("occurredAt", endMsExclusive),
              )
              .take(MAX_SCOPED_QUERY_ROWS),
          ),
        );
        docs = [...personal, ...grouped.flat()];
      }
    } else if (args.accountId) {
      if (scopeArgs.scope === "group") {
        docs = await ctx.db
          .query("trackerEvents")
          .withIndex("by_group_account_time", (q) => q.eq("groupId", scopeArgs.groupId).eq("accountId", args.accountId))
          .order("desc")
          .take(300);
      } else if (scopeArgs.scope === "all") {
        const personal = await ctx.db
          .query("trackerEvents")
          .withIndex("by_user_account_time", (q) => q.eq("userId", userId).eq("accountId", args.accountId))
          .order("desc")
          .take(300);
        const grouped = await Promise.all(
          userGroupIds.map((groupId) =>
            ctx.db
              .query("trackerEvents")
              .withIndex("by_group_account_time", (q) => q.eq("groupId", groupId).eq("accountId", args.accountId))
              .order("desc")
              .take(300),
          ),
        );
        docs = [...personal, ...grouped.flat()];
      } else {
        docs = await ctx.db
          .query("trackerEvents")
          .withIndex("by_user_account_time", (q) => q.eq("userId", userId).eq("accountId", args.accountId))
          .order("desc")
          .take(300);
      }
    } else {
      if (scopeArgs.scope === "group") {
        docs = await ctx.db
          .query("trackerEvents")
          .withIndex("by_group_tracker_time", (q) => q.eq("groupId", scopeArgs.groupId).eq("trackerType", FINANCE_TRACKER_TYPES.transaction))
          .order("desc")
          .take(300);
      } else if (scopeArgs.scope === "all") {
        const personal = tracker
          ? await ctx.db
              .query("trackerEvents")
              .withIndex("by_user_tracker_time", (q) => q.eq("userId", userId).eq("trackerId", tracker._id))
              .order("desc")
              .take(300)
          : [];
        const grouped = await Promise.all(
          userGroupIds.map((groupId) =>
            ctx.db
              .query("trackerEvents")
              .withIndex("by_group_tracker_time", (q) => q.eq("groupId", groupId).eq("trackerType", FINANCE_TRACKER_TYPES.transaction))
              .order("desc")
              .take(300),
          ),
        );
        docs = [...personal, ...grouped.flat()];
      } else {
        if (!tracker) return [];
        docs = await ctx.db
          .query("trackerEvents")
          .withIndex("by_user_tracker_time", (q) => q.eq("userId", userId).eq("trackerId", tracker._id))
          .order("desc")
          .take(300);
      }
    }

    const rows = docs
      .map(coerceTransactionFromDoc)
      .filter((row): row is NonNullable<typeof row> => row !== null)
      .filter((row) => !row.deletedAt)
      .filter((row) => matchesScope(row.groupId, scopeArgs))
      .filter((row) => (args.categoryId ? row.categoryId === args.categoryId : true))
      .filter((row) => (args.kind ? row.kind === args.kind : true))
      .sort((a, b) => b.occurredAt - a.occurredAt)
      .slice(0, MAX_LIST_TRANSACTIONS)
      .map(({ _id, occurredAt, dayKey, deletedAt: _deletedAt, ...data }) => ({
        id: _id,
        occurredAt,
        dayKey,
        ...data,
      }));

    return rows;
  },
});

export const getMonthlySummary = query({
  args: {
    monthKey: v.string(),
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all")),
    groupId: v.optional(v.id("finance_groups")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    parseMonthKey(args.monthKey);

    const scopeArgs = { scope: args.scope as FinanceScope, groupId: args.groupId };

    const [categories, transactions] = await Promise.all([
      getFinanceCategories(ctx, userId, userGroupIds, scopeArgs),
      listFinanceTransactionsInMonth(ctx, userId, userGroupIds, scopeArgs, args.monthKey),
    ]);

    let income = 0;
    let expense = 0;
    let savings = 0;
    let loanPayments = 0;

    const baseTotals = new Map<Id<"trackerItems">, number>();

    for (const tx of transactions) {
      if (tx.kind === "transfer") continue;

      if (tx.kind === "income") income += tx.amount;
      if (tx.kind === "expense") expense += tx.amount;
      if (tx.kind === "saving") savings += tx.amount;
      if (tx.kind === "loan_payment") loanPayments += tx.amount;

      const current = baseTotals.get(tx.categoryId) ?? 0;
      baseTotals.set(tx.categoryId, current + tx.amount);
    }

    const netBalance = income - expense - savings - loanPayments;
    const grouped = groupTotalsByCategory(categories, baseTotals).rows;

    return {
      monthKey: args.monthKey,
      income,
      expense,
      savings,
      loanPayments,
      netBalance,
      categories: grouped,
    };
  },
});

export const getCategoryBreakdown = query({
  args: {
    monthKey: v.string(),
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all")),
    groupId: v.optional(v.id("finance_groups")),
    parentCategoryId: v.optional(v.id("trackerItems")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    parseMonthKey(args.monthKey);

    const scopeArgs = { scope: args.scope as FinanceScope, groupId: args.groupId };

    const [categories, transactions] = await Promise.all([
      getFinanceCategories(ctx, userId, userGroupIds, scopeArgs),
      listFinanceTransactionsInMonth(ctx, userId, userGroupIds, scopeArgs, args.monthKey),
    ]);

    const categoryMap = new Map<Id<"trackerItems">, Doc<"trackerItems">>();
    for (const category of categories) {
      categoryMap.set(category._id, category);
    }

    const directTotals = new Map<Id<"trackerItems">, number>();
    for (const tx of transactions) {
      if (tx.kind === "transfer") continue;
      directTotals.set(tx.categoryId, (directTotals.get(tx.categoryId) ?? 0) + tx.amount);
    }

    const rollups = groupTotalsByCategory(categories, directTotals).rows;
    const rollupByCategory = new Map<Id<"trackerItems">, number>();
    for (const row of rollups) {
      rollupByCategory.set(row.categoryId, row.total);
    }

    const children = categories.filter((category) => {
      if (args.parentCategoryId) return category.parentId === args.parentCategoryId;
      return !category.parentId;
    });

    return children.map((category) => {
      const data = readCategoryData(category);
      const hasChildren = categories.some((candidate) => candidate.parentId === category._id);
      return {
        categoryId: category._id,
        parentId: category.parentId,
        name: data.name,
        type: data.type,
        total: rollupByCategory.get(category._id) ?? 0,
        hasChildren,
        canDrillDown: hasChildren,
      };
    });
  },
});

export const getAccountBalances = query({
  args: {
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all")),
    groupId: v.optional(v.id("finance_groups")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const scopeArgs = { scope: args.scope as FinanceScope, groupId: args.groupId };

    const [accounts, transactions] = await Promise.all([
      listScopedTrackerItems(ctx, userId, userGroupIds, FINANCE_TRACKER_TYPES.account, scopeArgs),
      listAllFinanceTransactions(ctx, userId, userGroupIds, scopeArgs),
    ]);

    const activeAccounts = accounts.filter((item) => !item.deletedAt);
    const rows = activeAccounts.map((account) => {
      const accountData = readAccountData(account);
      const movement = transactions.reduce((sum, tx) => sum + applyTransactionToAccountBalance(tx, account._id), 0);
      const balance = accountData.initialBalance + movement;
      return {
        accountId: account._id,
        name: accountData.name,
        type: accountData.type,
        currency: accountData.currency,
        initialBalance: accountData.initialBalance,
        movement,
        balance,
      };
    });

    const netWorth = rows.reduce((sum, row) => sum + row.balance, 0);

    return {
      currency: "EUR",
      netWorth,
      accounts: rows,
    };
  },
});

export const getPlannedVsActual = query({
  args: {
    monthKey: v.string(),
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all")),
    groupId: v.optional(v.id("finance_groups")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    parseMonthKey(args.monthKey);
    const scopeArgs = { scope: args.scope as FinanceScope, groupId: args.groupId };

    const [plans, transactions, categories] = await Promise.all([
      listScopedTrackerItems(ctx, userId, userGroupIds, FINANCE_TRACKER_TYPES.plan, scopeArgs),
      listFinanceTransactionsInMonth(ctx, userId, userGroupIds, scopeArgs, args.monthKey),
      getFinanceCategories(ctx, userId, userGroupIds, scopeArgs),
    ]);

    const plannedByCategory = new Map<Id<"trackerItems">, number>();
    for (const planDoc of plans) {
      if (planDoc.deletedAt) continue;
      const plan = readPlanData(planDoc);
      const plannedAmount = getPlannedAmountForMonth(plan, args.monthKey);
      if (plannedAmount <= 0) continue;
      plannedByCategory.set(plan.categoryId, (plannedByCategory.get(plan.categoryId) ?? 0) + plannedAmount);
    }

    const actualByCategory = new Map<Id<"trackerItems">, number>();
    for (const tx of transactions) {
      if (tx.kind === "transfer") continue;
      actualByCategory.set(tx.categoryId, (actualByCategory.get(tx.categoryId) ?? 0) + tx.amount);
    }

    const categoryMap = new Map<Id<"trackerItems">, string>();
    for (const category of categories) {
      const data = readCategoryData(category);
      categoryMap.set(category._id, data.name);
    }

    const categoryIds = new Set<Id<"trackerItems">>([
      ...plannedByCategory.keys(),
      ...actualByCategory.keys(),
    ]);

    const rows = Array.from(categoryIds).map((categoryId) => {
      const planned = plannedByCategory.get(categoryId) ?? 0;
      const actual = actualByCategory.get(categoryId) ?? 0;
      return {
        monthKey: args.monthKey,
        categoryId,
        categoryName: categoryMap.get(categoryId) ?? "Categoria",
        planned,
        actual,
        delta: actual - planned,
      };
    });

    rows.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));

    return {
      monthKey: args.monthKey,
      rows,
    };
  },
});

export const getLoanStatus = query({
  args: {
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all")),
    groupId: v.optional(v.id("finance_groups")),
    loanId: v.optional(v.id("trackerItems")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const scopeArgs = { scope: args.scope as FinanceScope, groupId: args.groupId };

    const loans = await listScopedTrackerItems(ctx, userId, userGroupIds, FINANCE_TRACKER_TYPES.loan, scopeArgs);

    const activeLoans = loans.filter((loan) => !loan.deletedAt);
    const scopedLoanIds = new Set<Id<"trackerItems">>(
      args.loanId ? [args.loanId] : activeLoans.map((loan) => loan._id),
    );

    const transactions = await listAllFinanceTransactions(ctx, userId, userGroupIds, scopeArgs);
    const paidByLoan = new Map<Id<"trackerItems">, number>();

    for (const tx of transactions) {
      if (tx.kind !== "loan_payment" || !tx.loanId) continue;
      if (!scopedLoanIds.has(tx.loanId)) continue;
      paidByLoan.set(tx.loanId, (paidByLoan.get(tx.loanId) ?? 0) + tx.amount);
    }

    const rows = activeLoans
      .filter((loan) => scopedLoanIds.has(loan._id))
      .map((loan) => {
        const data = readLoanData(loan);
        const totalPaid = paidByLoan.get(loan._id) ?? 0;
        const remainingPrincipal = Math.max(data.principal - totalPaid, 0);
        const progress = data.principal <= 0 ? 0 : Math.min(totalPaid / data.principal, 1);

        return {
          loanId: loan._id,
          name: data.name,
          principal: data.principal,
          interestRate: data.interestRate,
          termMonths: data.termMonths,
          startDate: data.startDate,
          type: data.type,
          totalPaid,
          remainingPrincipal,
          progress,
        };
      });

    return {
      currency: "EUR",
      loans: rows,
    };
  },
});

export const listSavingsStatus = query({
  args: {
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all")),
    groupId: v.optional(v.id("finance_groups")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const scopeArgs = { scope: args.scope as FinanceScope, groupId: args.groupId };

    const [savingItems, transactions] = await Promise.all([
      listScopedTrackerItems(ctx, userId, userGroupIds, FINANCE_TRACKER_TYPES.saving, scopeArgs),
      listAllFinanceTransactions(ctx, userId, userGroupIds, scopeArgs),
    ]);

    const activeSavings = savingItems.filter((item) => !item.deletedAt);
    const contributions = new Map<Id<"trackerItems">, number>();

    for (const tx of transactions) {
      if (tx.kind !== "saving" || !tx.savingId) continue;
      contributions.set(tx.savingId, (contributions.get(tx.savingId) ?? 0) + tx.amount);
    }

    return activeSavings.map((saving) => {
      const data = readSavingData(saving);
      const totalSaved = contributions.get(saving._id) ?? 0;
      const progress = data.targetAmount > 0 ? Math.min(totalSaved / data.targetAmount, 1) : 0;

      return {
        savingId: saving._id,
        name: data.name,
        targetAmount: data.targetAmount,
        targetDate: data.targetDate,
        totalSaved,
        remaining: Math.max(data.targetAmount - totalSaved, 0),
        progress,
      };
    });
  },
});

export const listPlanEntries = query({
  args: {
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all")),
    groupId: v.optional(v.id("finance_groups")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);

    const plans = await listScopedTrackerItems(ctx, userId, userGroupIds, FINANCE_TRACKER_TYPES.plan, {
      scope: args.scope as FinanceScope,
      groupId: args.groupId,
    });

    return plans
      .filter((plan) => !plan.deletedAt)
      .map((plan) => ({
        id: plan._id,
        ...readPlanData(plan),
      }));
  },
});

export const getFinanceDashboard = query({
  args: {
    monthKey: v.string(),
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all")),
    groupId: v.optional(v.id("finance_groups")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    parseMonthKey(args.monthKey);

    const scopeArgs = { scope: args.scope as FinanceScope, groupId: args.groupId };

    const [categories, monthTransactions, allTransactions, accountDocs, loanDocs, savingDocs] =
      await Promise.all([
        getFinanceCategories(ctx, userId, userGroupIds, scopeArgs),
        listFinanceTransactionsInMonth(ctx, userId, userGroupIds, scopeArgs, args.monthKey),
        listAllFinanceTransactions(ctx, userId, userGroupIds, scopeArgs),
        listScopedTrackerItems(ctx, userId, userGroupIds, FINANCE_TRACKER_TYPES.account, scopeArgs),
        listScopedTrackerItems(ctx, userId, userGroupIds, FINANCE_TRACKER_TYPES.loan, scopeArgs),
        listScopedTrackerItems(ctx, userId, userGroupIds, FINANCE_TRACKER_TYPES.saving, scopeArgs),
      ]);

    let income = 0;
    let expense = 0;
    let savingsTotal = 0;
    let loanPayments = 0;
    const baseTotals = new Map<Id<"trackerItems">, number>();

    for (const tx of monthTransactions) {
      if (tx.kind === "transfer") continue;
      if (tx.kind === "income") income += tx.amount;
      if (tx.kind === "expense") expense += tx.amount;
      if (tx.kind === "saving") savingsTotal += tx.amount;
      if (tx.kind === "loan_payment") loanPayments += tx.amount;
      baseTotals.set(tx.categoryId, (baseTotals.get(tx.categoryId) ?? 0) + tx.amount);
    }

    const summary = {
      monthKey: args.monthKey,
      income,
      expense,
      savings: savingsTotal,
      loanPayments,
      netBalance: income - expense - savingsTotal - loanPayments,
      categories: groupTotalsByCategory(categories, baseTotals).rows,
    };

    const activeAccounts = accountDocs.filter((item) => !item.deletedAt);
    const accountRows = activeAccounts.map((account) => {
      const accountData = readAccountData(account);
      const movement = allTransactions.reduce((sum, tx) => sum + applyTransactionToAccountBalance(tx, account._id), 0);
      return {
        accountId: account._id,
        name: accountData.name,
        type: accountData.type,
        currency: accountData.currency,
        initialBalance: accountData.initialBalance,
        movement,
        balance: accountData.initialBalance + movement,
      };
    });

    const accounts = {
      currency: "EUR",
      netWorth: accountRows.reduce((sum, row) => sum + row.balance, 0),
      accounts: accountRows,
    };

    const paidByLoan = new Map<Id<"trackerItems">, number>();
    for (const tx of allTransactions) {
      if (tx.kind !== "loan_payment" || !tx.loanId) continue;
      paidByLoan.set(tx.loanId, (paidByLoan.get(tx.loanId) ?? 0) + tx.amount);
    }

    const loans = {
      currency: "EUR",
      loans: loanDocs
        .filter((loan) => !loan.deletedAt)
        .map((loan) => {
          const data = readLoanData(loan);
          const totalPaid = paidByLoan.get(loan._id) ?? 0;
          const remainingPrincipal = Math.max(data.principal - totalPaid, 0);
          return {
            loanId: loan._id,
            name: data.name,
            principal: data.principal,
            interestRate: data.interestRate,
            termMonths: data.termMonths,
            startDate: data.startDate,
            type: data.type,
            totalPaid,
            remainingPrincipal,
            progress: data.principal <= 0 ? 0 : Math.min(totalPaid / data.principal, 1),
          };
        }),
    };

    const savingsByGoal = new Map<Id<"trackerItems">, number>();
    for (const tx of allTransactions) {
      if (tx.kind !== "saving" || !tx.savingId) continue;
      savingsByGoal.set(tx.savingId, (savingsByGoal.get(tx.savingId) ?? 0) + tx.amount);
    }

    const savings = savingDocs
      .filter((saving) => !saving.deletedAt)
      .map((saving) => {
        const data = readSavingData(saving);
        const totalSaved = savingsByGoal.get(saving._id) ?? 0;
        return {
          savingId: saving._id,
          name: data.name,
          targetAmount: data.targetAmount,
          targetDate: data.targetDate,
          totalSaved,
          remaining: Math.max(data.targetAmount - totalSaved, 0),
          progress: data.targetAmount > 0 ? Math.min(totalSaved / data.targetAmount, 1) : 0,
        };
      });

    return {
      monthKey: args.monthKey,
      summary,
      accounts,
      loans,
      savings,
    };
  },
});
