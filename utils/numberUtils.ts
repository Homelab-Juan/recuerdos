export function parseLocalizedDecimal(value: string): number {
  return Number.parseFloat(value.trim().replace(/,/g, '.'));
}

export function formatNumber(value: number): string {
  const n = Math.round(value);
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n).toString();
  return sign + abs.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}
