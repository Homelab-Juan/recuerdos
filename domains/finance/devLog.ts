export function devFinanceLog(event: string, data?: Record<string, unknown>) {
  if (__DEV__) {
    console.log(`[finance] ${event}`, data ?? {});
  }
}