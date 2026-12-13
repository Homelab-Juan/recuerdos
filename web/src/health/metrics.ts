/**
 * M10.9 Health metric registry mirror + exact decimal/time helpers.
 *
 * The registry below mirrors the server's eleven v1 canonical metrics
 * (server/internal/health/model.go): canonical unit, integer scale
 * and value class are copied from that single source of truth, never
 * invented here. Values travel as decimal strings (detail/list) or
 * normalized scaled integers (series); formatting here is exact
 * string/integer arithmetic — binary floating point never touches a
 * stored value, and an absent metric stays absent (never zero).
 */

export type MetricKind =
  | 'weight'
  | 'impedance'
  | 'body_fat_percent'
  | 'water_percent'
  | 'muscle_percent'
  | 'protein_percent'
  | 'bone_mass'
  | 'lean_body_mass'
  | 'basal_metabolic_rate'
  | 'visceral_fat_index'
  | 'metabolic_age';

export type ValueClass = 'direct' | 'client_calculated' | 'vendor_formula_index';

export interface MetricDef {
  kind: MetricKind;
  label: string;
  /** Canonical unit, or null for unitless vendor indexes. */
  unit: string | null;
  /** Server normalization scale: stored scaled value = value × scale. */
  scale: number;
  valueClass: ValueClass;
}

export const METRIC_ORDER: MetricKind[] = [
  'weight',
  'impedance',
  'body_fat_percent',
  'water_percent',
  'muscle_percent',
  'protein_percent',
  'bone_mass',
  'lean_body_mass',
  'basal_metabolic_rate',
  'visceral_fat_index',
  'metabolic_age',
];

export const METRIC_REGISTRY: Record<MetricKind, MetricDef> = {
  weight: { kind: 'weight', label: 'Weight', unit: 'kg', scale: 1000, valueClass: 'direct' },
  impedance: { kind: 'impedance', label: 'Impedance', unit: 'Ohm', scale: 10, valueClass: 'direct' },
  body_fat_percent: {
    kind: 'body_fat_percent', label: 'Body fat', unit: '%', scale: 1000, valueClass: 'client_calculated',
  },
  water_percent: {
    kind: 'water_percent', label: 'Water', unit: '%', scale: 1000, valueClass: 'client_calculated',
  },
  muscle_percent: {
    kind: 'muscle_percent', label: 'Muscle', unit: '%', scale: 1000, valueClass: 'client_calculated',
  },
  protein_percent: {
    kind: 'protein_percent', label: 'Protein', unit: '%', scale: 1000, valueClass: 'client_calculated',
  },
  bone_mass: {
    kind: 'bone_mass', label: 'Bone mass', unit: 'kg', scale: 1000, valueClass: 'client_calculated',
  },
  lean_body_mass: {
    kind: 'lean_body_mass', label: 'Lean body mass', unit: 'kg', scale: 1000, valueClass: 'client_calculated',
  },
  basal_metabolic_rate: {
    kind: 'basal_metabolic_rate', label: 'Basal metabolic rate', unit: 'kcal', scale: 1000,
    valueClass: 'client_calculated',
  },
  visceral_fat_index: {
    kind: 'visceral_fat_index', label: 'Visceral fat index', unit: null, scale: 1000,
    valueClass: 'vendor_formula_index',
  },
  metabolic_age: {
    kind: 'metabolic_age', label: 'Metabolic age', unit: null, scale: 1, valueClass: 'vendor_formula_index',
  },
};

/** Composition metrics given prominent dashboard cards (when reported). */
export const PROMINENT_COMPOSITION: MetricKind[] = [
  'body_fat_percent',
  'water_percent',
  'muscle_percent',
  'lean_body_mass',
  'protein_percent',
];

export function isMetricKind(kind: string): kind is MetricKind {
  return Object.prototype.hasOwnProperty.call(METRIC_REGISTRY, kind);
}

export function metricDef(kind: string): MetricDef | null {
  return isMetricKind(kind) ? METRIC_REGISTRY[kind] : null;
}

/** Human provenance-class label (never colour alone, never raw ids). */
export function valueClassLabel(valueClass: string): string {
  switch (valueClass) {
    case 'direct':
      return 'Measured by the scale';
    case 'client_calculated':
      return 'Calculated by the scale app';
    case 'vendor_formula_index':
      return 'Scale-app index';
    default:
      return 'Source not recorded';
  }
}

export function presenceLabel(presenceStatus: string): string {
  switch (presenceStatus) {
    case 'reported':
      return 'Reported';
    case 'missing':
      return 'Not reported';
    case 'unsupported':
      return 'Not supported by this device';
    case 'sentinel_missing':
      return 'No reading — the sensor reported nothing';
    case 'unreadable':
      return 'Unreadable';
    case 'not_applicable':
      return 'Not applicable';
    default:
      return 'Not reported';
  }
}

// ---------------------------------------------------------------- decimals

const DECIMAL_RE = /^(-?)(\d+)(?:\.(\d+))?$/;

/**
 * Round an exact scaled integer to hundredths (two decimal places,
 * half-up on magnitude) and format it, trimming redundant trailing
 * zeros. Integer arithmetic only — binary floating point never
 * touches a stored value. Display precision is capped at two
 * decimals by product decision (2026-12-13).
 */
function scaledToHundredths(scaled: bigint, scale: number): bigint {
  const s = BigInt(scale);
  const neg = scaled < 0n;
  const abs = neg ? -scaled : scaled;
  const num = abs * 100n;
  let q = num / s;
  const r = num % s;
  if (r * 2n >= s) q += 1n;
  return neg ? -q : q;
}

function formatScaledBigInt(scaled: bigint, scale: number): string {
  if (!Number.isInteger(scale) || scale < 1) return scaled.toString();
  const cents = scaledToHundredths(scaled, scale);
  const neg = cents < 0n;
  const abs = neg ? -cents : cents;
  const intPart = (abs / 100n).toString();
  const fracPart = (abs % 100n).toString().padStart(2, '0').replace(/0+$/, '');
  const sign = neg && abs !== 0n ? '-' : '';
  return fracPart ? `${sign}${intPart}.${fracPart}` : `${sign}${intPart}`;
}

/**
 * Format a delivered decimal string for display: rounded to at
 * most two decimal places (half-up), trailing zeros trimmed.
 * Returns null for text outside the server's decimal grammar.
 */
export function formatDecimalText(text: string | null | undefined): string | null {
  if (text == null) return null;
  const m = DECIMAL_RE.exec(text.trim());
  if (!m) return null;
  const [, neg, intRaw, fracRaw = ''] = m;
  const scaled = BigInt(intRaw + fracRaw);
  return formatScaledBigInt(neg === '-' ? -scaled : scaled, 10 ** fracRaw.length);
}

/**
 * Format a server normalized scaled integer for display, rounded
 * to at most two decimal places (e.g. 82340 at scale 1000 →
 * "82.34"; 31294 → "31.29"). Non-integer input yields null.
 */
export function formatScaledValue(scaled: number | null | undefined, scale: number): string | null {
  if (scaled == null || !Number.isSafeInteger(scaled)) return null;
  return formatScaledBigInt(BigInt(scaled), scale);
}

/** Signed difference between two scaled values, exact at the same scale. */
export function formatScaledDiff(
  a: number | null | undefined,
  b: number | null | undefined,
  scale: number,
): string | null {
  if (a == null || b == null || !Number.isSafeInteger(a) || !Number.isSafeInteger(b)) return null;
  const diff = BigInt(a) - BigInt(b);
  const body = formatScaledBigInt(diff < 0n ? -diff : diff, scale);
  if (diff === 0n) return body;
  return diff > 0n ? `+${body}` : `-${body}`;
}

/** Display text for one metric value (scaled form preferred when present). */
export function formatMetricScaled(
  def: MetricDef,
  scaled: number | null | undefined,
  fallbackText?: string | null,
): string | null {
  const fromScaled = formatScaledValue(scaled, def.scale);
  if (fromScaled != null) return def.unit ? `${fromScaled} ${def.unit}` : fromScaled;
  const fromText = formatDecimalText(fallbackText);
  if (fromText != null) return def.unit ? `${fromText} ${def.unit}` : fromText;
  return null;
}

export function formatMetricText(def: MetricDef, text: string | null | undefined): string | null {
  const fromText = formatDecimalText(text);
  if (fromText == null) return null;
  return def.unit ? `${fromText} ${def.unit}` : fromText;
}
