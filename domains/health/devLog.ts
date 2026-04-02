export function devHealthLog(event: string, data?: Record<string, unknown>) {
  if (__DEV__) {
    console.log(`[health] ${event}`, data ?? {});
  }
}
