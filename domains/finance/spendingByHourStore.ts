import type { Store, TransactionRow } from '@/lib/types/finance';

/**
 * Pure, view-ready projection of "spending by hour / by store" from real
 * `finance_transactions` fields only (`transactionTime`, `storeId`).
 *
 * Read-only projection, grounded in `DATA_INVENTORY.md` §6.3: those two fields
 * exist in the schema but are barely populated in dev (`transactionTime` 3/20,
 * `storeId` 1/20), so the coverage counts below are reported as-is and the
 * breakdowns show ONLY the buckets that actually carry real data. No smoothing,
 * sampling, interpolation, or invented bars — every number is a real sum over
 * the read rows, and sparse dimensions surface a "not enough data" state with
 * the real coverage counts instead of a fabricated distribution.
 */

export interface HourBucket {
  /** 0-23, parsed from the leading `HH` of `transactionTime`. */
  hour: number;
  /** Count of expense transactions in that hour. */
  count: number;
  /** Sum of absolute expense amounts in that hour. */
  amount: number;
}

export interface StoreBucket {
  storeId: string;
  /** Store name from `finance_stores`; empty when the id has no matching store. */
  name: string;
  count: number;
  amount: number;
}

export interface SpendingByHourStore {
  /** Total transactions read (the denominator of every coverage count). */
  total: number;
  /** Transactions that carry a `transactionTime` (the "by hour" coverage). */
  withTime: number;
  /** Transactions that carry a `storeId` (the "by store" coverage). */
  withStore: number;
  /** One bucket per hour that has ≥1 timed expense, ascending hour. */
  hours: HourBucket[];
  /** One bucket per store that has ≥1 store-tagged expense, amount-desc. */
  stores: StoreBucket[];
  /** `false` when no transactions were read at all. */
  hasAny: boolean;
}

const EMPTY: SpendingByHourStore = {
  total: 0,
  withTime: 0,
  withStore: 0,
  hours: [],
  stores: [],
  hasAny: false,
};

function parseHour(transactionTime: string | undefined): number | null {
  if (typeof transactionTime !== 'string' || transactionTime.length < 2) return null;
  const hour = Number.parseInt(transactionTime.slice(0, 2), 10);
  return Number.isNaN(hour) || hour < 0 || hour > 23 ? null : hour;
}

export function buildSpendingByHourStore(
  transactions: TransactionRow[],
  stores: Store[],
): SpendingByHourStore {
  const total = transactions.length;
  if (total === 0) return EMPTY;

  const withTime = transactions.filter(
    (tx) => parseHour(tx.transactionTime) !== null,
  ).length;
  const withStore = transactions.filter(
    (tx) => typeof tx.storeId === 'string' && tx.storeId.length > 0,
  ).length;

  const storeNameById = new Map<string, string>();
  for (const store of stores) storeNameById.set(store.id, store.name);

  const hourBuckets = new Map<number, { count: number; amount: number }>();
  const storeBuckets = new Map<string, { count: number; amount: number }>();

  for (const tx of transactions) {
    // "Spending" = expenses only; the magnitude is the absolute amount.
    if (tx.kind !== 'expense') continue;
    const amount = Math.abs(tx.amount);

    const hour = parseHour(tx.transactionTime);
    if (hour !== null) {
      const bucket = hourBuckets.get(hour) ?? { count: 0, amount: 0 };
      bucket.count += 1;
      bucket.amount += amount;
      hourBuckets.set(hour, bucket);
    }

    if (typeof tx.storeId === 'string' && tx.storeId.length > 0) {
      const bucket = storeBuckets.get(tx.storeId) ?? { count: 0, amount: 0 };
      bucket.count += 1;
      bucket.amount += amount;
      storeBuckets.set(tx.storeId, bucket);
    }
  }

  const hours: HourBucket[] = [...hourBuckets.entries()]
    .map(([hour, b]) => ({ hour, count: b.count, amount: b.amount }))
    .sort((a, b) => a.hour - b.hour);

  const storesOut: StoreBucket[] = [...storeBuckets.entries()]
    .map(([storeId, b]) => ({
      storeId,
      name: storeNameById.get(storeId) ?? '',
      count: b.count,
      amount: b.amount,
    }))
    .sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));

  return { total, withTime, withStore, hours, stores: storesOut, hasAny: true };
}
