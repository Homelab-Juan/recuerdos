/**
 * Detect a likely-truncated `.take(N)` shared-data read and surface it in the
 * Convex logs instead of silently dropping rows (Finding #9 / Phase 2d Fix 2).
 *
 * Convex `.take(limit)` returns exactly `limit` rows when the real result set
 * is larger — with no continuation cursor, no error, and no `hasMore` flag.
 * `rowsLength >= limit` is the only signal that data may be missing, so call
 * sites compare their `.take(...)` result length against the limit and, when
 * it matches, log IDs/counts (never record contents) for production
 * investigation.
 *
 * Matches the existing `LOG  [finance] <event> key=value ...` convention used
 * by `splitExpansion.ts` (`splitItems_over_cap`) and `loans.ts`
 * (`loanReviewReminders_over_batch_size`) — visible in the Convex logs
 * dashboard; ops can grep for the `event` to confirm a truncation is firing.
 */
export function warnIfTruncated(opts: {
  limit: number;
  rowsLength: number;
  event: string;
  context: Record<string, string | number>;
}): void {
  if (opts.rowsLength >= opts.limit) {
    const details = Object.entries(opts.context)
      .map(([k, v]) => `${k}=${v}`)
      .join(" ");
    console.warn(
      `LOG  [finance] ${opts.event} limit=${opts.limit} rows=${opts.rowsLength} ${details}`,
    );
  }
}
