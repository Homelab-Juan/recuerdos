export function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function validateDayKey(dayKey: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) {
    throw new Error("Fecha invalida");
  }
}

export function dayKeyToDate(dayKey: string): Date {
  validateDayKey(dayKey);
  const [year, month, day] = dayKey.split("-").map((part) => Number.parseInt(part, 10));
  const date = new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0));
  if (toDayKey(date) !== dayKey) {
    throw new Error("Fecha invalida");
  }
  return date;
}

export function parseDayKey(dayKey: string): Date {
  return dayKeyToDate(dayKey);
}

export function toDayKey(date: Date): string {
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

export function ensureDayKey(dayKey: string): string {
  dayKeyToDate(dayKey);
  return dayKey;
}
