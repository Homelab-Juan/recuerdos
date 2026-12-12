/**
 * integer-minor money helpers (ADR 0009 D2). All calculations use
 * integer arithmetic on minor units; no floating point ever touches a
 * monetary value. Formatting groups digits manually (es-ES style) so
 * no float conversion is needed even at the 2^53-1 bound.
 */

/** ISO 4217 minor-unit exponents pinned for v1 (EUR only). */
export const CURRENCY_EXPONENTS: Record<string, number> = {
  EUR: 2,
};

export function currencyExponent(code: string): number {
  const exp = CURRENCY_EXPONENTS[code.toUpperCase()];
  if (exp === undefined) throw new Error(`unsupported currency: ${code}`);
  return exp;
}

export const MAX_MINOR = 9007199254740991;

/** Format minor units as e.g. `1.234,56 €` (es-ES grouping, no floats). */
export function formatMinor(minor: number, currencyCode = 'EUR'): string {
  if (!Number.isSafeInteger(minor)) {
    throw new Error('amount is not a safe integer number of minor units');
  }
  const exp = currencyExponent(currencyCode);
  const sign = minor < 0 ? '-' : '';
  const digits = String(Math.abs(minor)).padStart(exp + 1, '0');
  const intPart = exp === 0 ? digits : digits.slice(0, -exp);
  const fracPart = exp === 0 ? '' : digits.slice(-exp);
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${grouped}${exp === 0 ? '' : `,${fracPart}`} €`;
}

/**
 * Parse a user-entered amount ("12", "12.3", "12,34", "1.234,56",
 * "1,234.56", "-5.00", "12 €") into integer minor units using string
 * arithmetic only. Throws Error with a user-facing message.
 */
export function parseAmountToMinor(input: string, currencyCode = 'EUR'): number {
  const exp = currencyExponent(currencyCode);
  let s = input.trim().replace(/\s|€/g, '');
  if (s === '') throw new Error('Enter an amount.');
  let negative = false;
  if (s.startsWith('-')) {
    negative = true;
    s = s.slice(1);
  } else if (s.startsWith('+')) {
    s = s.slice(1);
  }
  if (!/^[0-9][0-9.,]*$/.test(s)) throw new Error('Amount must be a number.');

  // Resolve decimal separator: the last of '.'/',' wins when both occur;
  // a lone separator followed by 1-2 digits (or !=3 when exponent!=0) is
  // decimal; a lone separator followed by exactly 3 digits groups thousands.
  let intDigits: string;
  let fracDigits = '';
  const lastDot = s.lastIndexOf('.');
  const lastComma = s.lastIndexOf(',');
  if (lastDot >= 0 && lastComma >= 0) {
    const decIdx = Math.max(lastDot, lastComma);
    const thouSep = decIdx === lastDot ? ',' : '.';
    intDigits = s.slice(0, decIdx).split(thouSep).join('');
    fracDigits = s.slice(decIdx + 1);
  } else if (lastDot >= 0 || lastComma >= 0) {
    const idx = Math.max(lastDot, lastComma);
    const tail = s.slice(idx + 1);
    if (tail.length === 3 && exp !== 3) {
      // Thousands separator with no fraction, e.g. "1.234" / "1,234".
      intDigits = s.split(s[idx]).join('');
    } else {
      intDigits = s.slice(0, idx);
      fracDigits = tail;
    }
  } else {
    intDigits = s;
  }
  if (!/^\d+$/.test(intDigits)) throw new Error('Amount must be a number.');
  if (fracDigits !== '' && !/^\d+$/.test(fracDigits)) {
    throw new Error('Amount must be a number.');
  }
  if (fracDigits.length > exp) {
    throw new Error(`Use at most ${exp} decimal places.`);
  }
  fracDigits = fracDigits.padEnd(exp, '0');
  const minorStr = `${intDigits.replace(/^0+(?=\d)/, '')}${fracDigits}`.replace(/^0+(?=\d)/, '');
  const magnitude = Number(minorStr === '' ? '0' : minorStr);
  if (!Number.isSafeInteger(magnitude) || magnitude > MAX_MINOR) {
    throw new Error('Amount is too large.');
  }
  return negative ? -magnitude : magnitude;
}

/** Local calendar date (YYYY-MM-DD) for form defaults — never UTC-shifted. */
export function todayLocalDate(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}
