/**
 * DA2 mobile summary grouping (proposal §6.5, LA3 presentation): collapse
 * repeated rows for the same recurring rule into one entity row with a ×N
 * count badge ("Nómina · +3.100,00/mes · 7").
 *
 * Presentation-only — the underlying rows are untouched and the full
 * month-expanded list stays one tap away. Pure module (vitest-executed);
 * the screen's richer row types are structurally assignable to the inputs.
 */

export type GroupableRecurring = {
  kind: string;
  name: string;
  amount: number;
  frequency: string;
  interval?: number;
  accountId: string;
};

export type GroupablePlanningItem = {
  type: 'recurring' | 'loan';
  nextOccurrence: Date;
  isShared: boolean;
  recurring?: GroupableRecurring;
  loan?: unknown;
};

export type RecurringGroup<T> = {
  key: string;
  name: string;
  kind: string;
  monthlyAmount: number;
  count: number;
  members: T[];
  nextOccurrence: Date;
};

export function recurringGroupKey(recurring: GroupableRecurring): string {
  return [recurring.kind, recurring.name, recurring.amount, recurring.frequency, recurring.accountId].join('|');
}

export function normalizeRecurringToMonthly(
  recurring: Pick<GroupableRecurring, 'frequency' | 'amount' | 'interval'>,
): number {
  switch (recurring.frequency) {
    case 'daily':
      return recurring.amount * 30;
    case 'weekly':
      return (recurring.amount * 52) / 12;
    case 'semiMonthly':
      return recurring.amount * 2;
    case 'monthly':
      return recurring.amount;
    case 'intervalMonths':
      return recurring.amount / (recurring.interval ?? 2);
    case 'yearly':
      return recurring.amount / 12;
    case 'intervalYears':
      return recurring.amount / ((recurring.interval ?? 2) * 12);
    default:
      return recurring.amount;
  }
}

export function groupRecurringItems<T extends GroupablePlanningItem>(items: T[]): RecurringGroup<T>[] {
  const groups = new Map<string, RecurringGroup<T>>();
  for (const item of items) {
    if (item.type !== 'recurring' || !item.recurring) continue;
    const recurring = item.recurring;
    const key = recurringGroupKey(recurring);
    const existing = groups.get(key);
    if (existing) {
      existing.members.push(item);
      existing.count += 1;
      if (item.nextOccurrence < existing.nextOccurrence) existing.nextOccurrence = item.nextOccurrence;
    } else {
      groups.set(key, {
        key,
        name: recurring.name,
        kind: recurring.kind,
        monthlyAmount: normalizeRecurringToMonthly(recurring),
        count: 1,
        members: [item],
        nextOccurrence: item.nextOccurrence,
      });
    }
  }
  return [...groups.values()].sort((a, b) => a.nextOccurrence.getTime() - b.nextOccurrence.getTime());
}
