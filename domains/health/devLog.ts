export function devHealthLog(event: string, data?: Record<string, unknown>) {
  if (__DEV__) {
    console.log(`[health] ${event}`, data ?? {});
  }
}

// Regression safety net for the UNIQUE(user_id, type) constraint on
// health_trackers: every reader below takes trackers[0], so a second
// same-type tracker would silently split events across ids. Dev-only, no
// behavior change — if a future code path ever bypasses the constraint,
// this is noisy instead of silent.
export function warnIfDuplicateTrackers(
  trackers: readonly { id: string }[],
  type: string,
  site: string,
): void {
  if (__DEV__ && trackers.length > 1) {
    console.warn(
      `[health] duplicate ${type} trackers observed at ${site}: reading [0] of ${trackers.length}`,
      { ids: trackers.map((t) => t.id) },
    );
  }
}
