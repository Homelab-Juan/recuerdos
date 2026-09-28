import { z } from 'zod';

export const toolSchemas = {
  addTransaction: z.object({
    amount: z.number().finite().positive().describe('Positive transaction amount'),
    category: z.string().trim().min(1).max(100).describe('Exact existing category name'),
    description: z.string().trim().min(1).max(200).describe('Transaction description'),
    type: z.enum(['income', 'expense']),
    account: z.string().trim().min(1).max(100).optional().describe('Exact account name; required if there is more than one account'),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('Local calendar date YYYY-MM-DD; defaults to today'),
  }),
  addWorkout: z.object({
    type: z.string().trim().min(1).max(100).describe('Workout type or name'),
    durationMinutes: z.number().finite().positive().max(1440),
    calories: z.number().finite().positive().optional(),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('Local calendar date YYYY-MM-DD; defaults to today'),
  }),
  getBalance: z.object({}),
  getTransactions: z.object({ limit: z.number().int().min(1).max(20).optional() }),
  getWorkouts: z.object({ limit: z.number().int().min(1).max(20).optional() }),
} as const;

export type ToolName = keyof typeof toolSchemas;

export const toolDefinitions = [
  { name: 'addTransaction', description: 'Propose adding an income or expense transaction. Requires user confirmation before anything is saved. Use exact existing category and account names.', parameters: toolSchemas.addTransaction },
  { name: 'addWorkout', description: 'Propose logging a workout session. Requires user confirmation before it is saved.', parameters: toolSchemas.addWorkout },
  { name: 'getBalance', description: 'Get current balances for the user’s finance accounts.', parameters: toolSchemas.getBalance },
  { name: 'getTransactions', description: 'List the most recent finance transactions (maximum 20).', parameters: toolSchemas.getTransactions },
  { name: 'getWorkouts', description: 'List the most recent workout sessions (maximum 20).', parameters: toolSchemas.getWorkouts },
] as const;
