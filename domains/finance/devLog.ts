export function devFinanceLog(event: string, data?: Record<string, unknown>) {
  const payload = data ? JSON.stringify(data) : '{}';
  console.log(`LOG  [finance] ${event} ${payload}`);
}