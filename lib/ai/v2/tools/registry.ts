import { z } from 'zod';

import { toDayKey } from '@/shared/utils/dateUtils';
import type { UserId } from '@/lib/types/branded';
import type { AccountId, CategoryId } from '@/lib/types/branded';
import { toolDefinitions, toolSchemas } from './schemas';

export type ToolDefinition = {
  name: string;
  description: string;
  parameters: z.ZodTypeAny;
};

export type ToolCall = {
  name: string;
  arguments: Record<string, unknown>;
};

export type ToolResult =
  | { ok: true; data: unknown }
  | { ok: false; error: string };

export type ToolContext = {
  userId: UserId;
};

export type ToolProposal = {
  kind: 'transaction' | 'workout';
  values: Record<string, unknown>;
};

export type Tool = {
  definition: ToolDefinition;
  prepare: (call: ToolCall, ctx: ToolContext) => Promise<ToolResult>;
  commit?: (values: Record<string, unknown>, ctx: ToolContext) => Promise<ToolResult>;
};

function fail(error: string): ToolResult {
  return { ok: false, error };
}

const addTransactionTool: Tool = {
  definition: {
    name: 'addTransaction',
    description: 'Propose adding an income or expense transaction. Requires user confirmation before anything is saved. Use exact existing category and account names.',
    parameters: toolSchemas.addTransaction,
  },
  prepare: async (call, ctx) => {
    const parsed = toolSchemas.addTransaction.safeParse(call.arguments);
    if (!parsed.success) return fail('Transaction details are invalid.');
    const values = parsed.data;

    const [{ accountRepository }, { categoryRepository }] = await Promise.all([
      import('@/lib/repositories/finance/accountRepository'),
      import('@/lib/repositories/finance/categoryRepository'),
    ]);
    const [accounts, categories] = await Promise.all([
      accountRepository.list(ctx.userId),
      categoryRepository.list(ctx.userId),
    ]);
    const ownedAccounts = accounts.filter((account) => String(account.userId) === String(ctx.userId));
    const ownedCategories = categories.filter((category) => String(category.userId) === String(ctx.userId));
    const accountMatches = values.account
      ? ownedAccounts.filter((account) => account.name.toLocaleLowerCase() === values.account!.toLocaleLowerCase())
      : ownedAccounts;
    if (accountMatches.length !== 1) {
      return fail(accountMatches.length === 0 ? 'No matching account. Ask the user to choose an existing account.' : 'More than one account is available. Ask the user which account to use.');
    }

    const categoryMatches = ownedCategories.filter(
      (category) => category.name.toLocaleLowerCase() === values.category.toLocaleLowerCase(),
    );
    if (categoryMatches.length !== 1) {
      return fail(categoryMatches.length === 0 ? 'No exact matching category. Ask the user to choose an existing category.' : 'More than one category has that name. Ask the user to clarify.');
    }

    return {
      ok: true,
      data: {
        proposal: {
          kind: 'transaction',
          values: {
            amount: values.amount,
            categoryId: categoryMatches[0].id,
            categoryName: categoryMatches[0].name,
            description: values.description,
            type: values.type,
            accountId: accountMatches[0].id,
            accountName: accountMatches[0].name,
            dayKey: values.date ?? toDayKey(new Date()),
          },
        } satisfies ToolProposal,
      },
    };
  },
  commit: async (values, ctx) => {
    const parsed = z.object({
      amount: z.number().finite().positive(),
      categoryId: z.string().min(1),
      description: z.string().min(1).max(200),
      type: z.enum(['income', 'expense']),
      accountId: z.string().min(1),
      dayKey: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    }).safeParse(values);
    if (!parsed.success) return fail('The transaction proposal is invalid.');

    const [{ accountRepository }, { categoryRepository }] = await Promise.all([
      import('@/lib/repositories/finance/accountRepository'),
      import('@/lib/repositories/finance/categoryRepository'),
    ]);
    const [accounts, categories] = await Promise.all([
      accountRepository.list(ctx.userId),
      categoryRepository.list(ctx.userId),
    ]);
    if (!accounts.some((account) => String(account.userId) === String(ctx.userId) && String(account.id) === parsed.data.accountId)) {
      return fail('The selected account is no longer available to this user.');
    }
    if (!categories.some((category) => String(category.userId) === String(ctx.userId) && String(category.id) === parsed.data.categoryId)) {
      return fail('The selected category is no longer available to this user.');
    }

    const { transactionRepository } = await import('@/lib/repositories/finance/transactionRepository');
    const saved = await transactionRepository.create({
      userId: ctx.userId,
      accountId: parsed.data.accountId as AccountId,
      categoryId: parsed.data.categoryId as CategoryId,
      amount: parsed.data.amount,
      kind: parsed.data.type,
      name: parsed.data.description,
      dayKey: parsed.data.dayKey,
      occurredAt: new Date(`${parsed.data.dayKey}T12:00:00`).getTime(),
      source: 'assistant',
    });
    return { ok: true, data: { id: saved.id, amount: parsed.data.amount, dayKey: parsed.data.dayKey } };
  },
};

const addWorkoutTool: Tool = {
  definition: {
    name: 'addWorkout',
    description: 'Propose logging a workout session. Requires user confirmation before it is saved.',
    parameters: toolSchemas.addWorkout,
  },
  prepare: async (call) => {
    const parsed = toolSchemas.addWorkout.safeParse(call.arguments);
    if (!parsed.success) return fail('Workout details are invalid.');
    const values = parsed.data;
    return {
      ok: true,
      data: {
        proposal: {
          kind: 'workout',
          values: {
            ...values,
            dayKey: values.date ?? toDayKey(new Date()),
            externalId: `assistant-${Date.now()}-${Math.random().toString(36).slice(2)}`,
          },
        } satisfies ToolProposal,
      },
    };
  },
  commit: async (values, ctx) => {
    const parsed = z.object({
      type: z.string().trim().min(1).max(100),
      durationMinutes: z.number().finite().positive().max(1440),
      calories: z.number().finite().positive().optional(),
      dayKey: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      externalId: z.string().min(1),
    }).safeParse(values);
    if (!parsed.success) return fail('The workout proposal is invalid.');

    const startedAt = new Date(`${parsed.data.dayKey}T12:00:00`).getTime();
    const endedAt = startedAt + parsed.data.durationMinutes * 60_000;
    const { workoutRepository } = await import('@/lib/repositories/fitness/workoutRepository');
    const saved = await workoutRepository.importWorkout(ctx.userId, {
      externalId: parsed.data.externalId,
      dayKey: parsed.data.dayKey,
      startedAt,
      endedAt,
      durationSeconds: parsed.data.durationMinutes * 60,
      name: parsed.data.type,
      ...(parsed.data.calories ? { healthKitData: { activeEnergyData: [{ value: parsed.data.calories }] } } : {}),
      source: 'assistant',
    });
    return { ok: true, data: { id: saved.data.id, name: parsed.data.type, dayKey: parsed.data.dayKey } };
  },
};

const getBalanceTool: Tool = {
  definition: { name: 'getBalance', description: 'Get current balances for the user’s finance accounts.', parameters: toolSchemas.getBalance },
  prepare: async (_call, ctx) => {
    const { accountRepository } = await import('@/lib/repositories/finance/accountRepository');
    const accounts = await accountRepository.list(ctx.userId);
    return { ok: true, data: accounts.map(({ name, currency, currentBalance }) => ({ name, currency, currentBalance })) };
  },
};

const getTransactionsTool: Tool = {
  definition: { name: 'getTransactions', description: 'List the most recent finance transactions (maximum 20).', parameters: toolSchemas.getTransactions },
  prepare: async (call, ctx) => {
    const parsed = toolSchemas.getTransactions.safeParse(call.arguments);
    if (!parsed.success) return fail('The transaction query is invalid.');
    const [{ transactionRepository }, { categoryRepository }] = await Promise.all([
      import('@/lib/repositories/finance/transactionRepository'),
      import('@/lib/repositories/finance/categoryRepository'),
    ]);
    const [transactions, categories] = await Promise.all([
      transactionRepository.list(String(ctx.userId), undefined, parsed.data.limit ?? 10),
      categoryRepository.list(String(ctx.userId)),
    ]);
    const categoryNames = new Map(categories.map((category) => [String(category.id), category.name]));
    return { ok: true, data: transactions.map(({ categoryId, dayKey, amount, kind, name }) => ({
      dayKey,
      amount,
      kind,
      name,
      ...(categoryId ? { category: categoryNames.get(String(categoryId)) } : {}),
    })) };
  },
};

const getWorkoutsTool: Tool = {
  definition: { name: 'getWorkouts', description: 'List the most recent workout sessions (maximum 20).', parameters: toolSchemas.getWorkouts },
  prepare: async (call, ctx) => {
    const parsed = toolSchemas.getWorkouts.safeParse(call.arguments);
    if (!parsed.success) return fail('The workout query is invalid.');
    const { workoutRepository } = await import('@/lib/repositories/fitness/workoutRepository');
    const workouts = await workoutRepository.listWorkouts(String(ctx.userId), { userId: String(ctx.userId) as UserId, limit: parsed.data.limit ?? 10 });
    return { ok: true, data: workouts.map(({ dayKey, durationSeconds, name }) => ({ dayKey, durationMinutes: Math.round(durationSeconds / 60), name })) };
  },
};

const implementations: Record<string, Tool> = {
  addTransaction: addTransactionTool,
  addWorkout: addWorkoutTool,
  getBalance: getBalanceTool,
  getTransactions: getTransactionsTool,
  getWorkouts: getWorkoutsTool,
};

export const tools: Tool[] = toolDefinitions.map((definition) => ({
  ...implementations[definition.name],
  definition,
}));

export function getTool(name: string): Tool | undefined {
  return tools.find((tool) => tool.definition.name === name);
}

export function listTools(): ToolDefinition[] {
  return tools.map((tool) => tool.definition);
}
