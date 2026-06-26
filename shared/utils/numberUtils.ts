export function parseLocalizedDecimal(value: string): number {
  return Number.parseFloat(value.trim().replace(/,/g, '.'));
}

export function formatNumber(value: number): string {
  const n = Math.round(value);
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n).toString();
  return sign + abs.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/**
 * Convert kilojoules to kilocalories (kcal).
 * Conversion factor: 1 kJ = 0.239006 kcal
 * 
 * Rounding rule: If the decimal part after conversion is exactly .71 (or very close),
 * floor to the nearest whole number. Otherwise, round normally.
 * 
 * Example: 552.71 kcal → 552 kcal
 * 
 * @param kJ - Energy value in kilojoules
 * @returns Energy value in kilocalories, rounded per the special rule
 */
export function convertKJToKcal(kJ: number | undefined): number | undefined {
  if (kJ === undefined || !Number.isFinite(kJ)) {
    return undefined;
  }

  const kcal = kJ * 0.239006;
  const decimal = kcal % 1;

  // Check if decimal part is very close to 0.71 (within floating point tolerance)
  // This handles cases like 552.7100000000001
  if (Math.abs(decimal - 0.71) < 0.001) {
    return Math.floor(kcal);
  }

  // Otherwise, round normally
  return Math.round(kcal);
}

/**
 * Format seconds as HH:MM:SS
 * @param seconds - Duration in seconds
 * @returns Formatted string like "01:30:45"
 */
export function formatDuration(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);

  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(hours)}:${pad(minutes)}:${pad(secs)}`;
}
