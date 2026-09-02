import type { Recurring } from '@/lib/types/finance';
import { nextOccurrenceForRecurring } from '@/domains/finance/utils/recurrenceTiming';
import { quotaForObligation, type ObligationState } from './annualProvisioning';

type RecurringWithId = Recurring & { id?: string };

export type InstallmentStatus = 'unpaid' | 'partial' | 'paid';
export type InstallmentGroup = {
  groupId: string;
  kind: 'annual_split' | 'bnpl' | 'loan';
  name: string;
  total: number;
  installments: Array<{ dueDayKey: string; amount: number; number: number; count: number; status: InstallmentStatus; sourceRef: string }>;
};

export function validateRecurringSplit(parent: Recurring, children: Recurring[]): void {
  if (parent.isActive) throw new Error('parent_inactive_required');
  if (parent.parentRecurringId) throw new Error('single_level');
  let percentTotal = 0;
  for (const child of children) {
    if (!child.parentRecurringId) throw new Error('parent_required');
    if (child.parentRecurringId === (child as RecurringWithId).id) throw new Error('self_reference');
    if (child.parentRecurringId && child.parentRecurringId !== (parent as RecurringWithId).id) throw new Error('single_level');
    if (child.userId !== parent.userId) throw new Error('ownership');
    percentTotal += child.installmentPercent ?? 0;
    if (Math.abs(child.amount - parent.amount * (child.installmentPercent ?? 0) / 100) > 0.01) throw new Error('amount_mismatch');
  }
  if (Math.abs(percentTotal - 100) > 0.01) throw new Error('percent_total');
}

function key(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function fromRecurringSplit(parent: Recurring, children: Recurring[], paidDayKeys: string[] = [], today = new Date()): InstallmentGroup {
  const paid = new Set(paidDayKeys);
  const installments = children.map((child) => ({ child, date: nextOccurrenceForRecurring(child, today) }))
    .sort((a, b) => a.date.getTime() - b.date.getTime());
  return {
    groupId: String((parent as RecurringWithId).id ?? ''), kind: 'annual_split', name: parent.name, total: parent.amount,
    installments: installments.map(({ child, date }, index) => ({ dueDayKey: key(date), amount: child.amount, number: index + 1, count: children.length, status: paid.has(key(date)) ? 'paid' : 'unpaid', sourceRef: String((child as RecurringWithId).id ?? '') })),
  };
}

export function groupTotal(group: InstallmentGroup): number {
  const sum = group.installments.reduce((total, installment) => total + installment.amount, 0);
  if (Math.abs(sum - group.total) > 0.01) throw new Error('group_total_mismatch');
  return group.total;
}

export function groupRemaining(group: InstallmentGroup, today: Date): number {
  const todayKey = key(today);
  return group.installments.filter((installment) => installment.status !== 'paid' && installment.dueDayKey >= todayKey).reduce((sum, installment) => sum + installment.amount, 0);
}

export function nextDueInstallment(group: InstallmentGroup, today: Date) {
  const todayKey = key(today);
  return group.installments.find((installment) => installment.status !== 'paid' && installment.dueDayKey >= todayKey) ?? null;
}

export function countdown(group: InstallmentGroup, today: Date) {
  const installment = nextDueInstallment(group, today);
  if (!installment) return null;
  const due = new Date(`${installment.dueDayKey}T00:00:00Z`);
  const monthsLeft = Math.max(0, (due.getUTCFullYear() - today.getUTCFullYear()) * 12 + due.getUTCMonth() - today.getUTCMonth());
  return { number: installment.number, count: installment.count, dueDayKey: installment.dueDayKey, monthsLeft };
}

export function dueWithinWeek(group: InstallmentGroup, today: Date) {
  const from = new Date(today); from.setHours(0, 0, 0, 0);
  const to = new Date(from); to.setDate(to.getDate() + 7);
  return group.installments.filter((installment) => installment.status !== 'paid' && new Date(`${installment.dueDayKey}T00:00:00`) >= from && new Date(`${installment.dueDayKey}T00:00:00`) <= to);
}

export function quotaForGroup(group: InstallmentGroup, state: ObligationState, today: Date): number {
  if (group.kind !== 'annual_split') throw new Error('not_applicable');
  return quotaForObligation(state.obligation, state, today);
}
