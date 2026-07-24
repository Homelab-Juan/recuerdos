export function getRelativeLuminance(hex: string): number {
  const c = hex.replace('#', '');
  if (c.length !== 6) return 0;
  const r = parseInt(c.substring(0, 2), 16) / 255;
  const g = parseInt(c.substring(2, 4), 16) / 255;
  const b = parseInt(c.substring(4, 6), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function getContrastTextColor(bgHex: string): string {
  return getRelativeLuminance(bgHex) > 0.5 ? '#1a1a1a' : '#f5f5f5';
}
