import { describe, expect, it } from 'vitest';
import {
  METRIC_ORDER,
  METRIC_REGISTRY,
  formatDecimalText,
  formatMetricScaled,
  formatMetricText,
  formatScaledDiff,
  formatScaledValue,
  isMetricKind,
  metricDef,
  presenceLabel,
  valueClassLabel,
} from './metrics';

describe('health metric registry mirror', () => {
  it('mirrors the eleven server metrics with canonical units and scales', () => {
    expect(METRIC_ORDER).toEqual([
      'weight', 'impedance', 'body_fat_percent', 'water_percent', 'muscle_percent',
      'protein_percent', 'bone_mass', 'lean_body_mass', 'basal_metabolic_rate',
      'visceral_fat_index', 'metabolic_age',
    ]);
    expect(METRIC_REGISTRY.weight).toMatchObject({ unit: 'kg', scale: 1000, valueClass: 'direct' });
    expect(METRIC_REGISTRY.impedance).toMatchObject({ unit: 'Ohm', scale: 10, valueClass: 'direct' });
    expect(METRIC_REGISTRY.body_fat_percent).toMatchObject({ unit: '%', scale: 1000, valueClass: 'client_calculated' });
    expect(METRIC_REGISTRY.basal_metabolic_rate).toMatchObject({ unit: 'kcal', scale: 1000 });
    expect(METRIC_REGISTRY.visceral_fat_index).toMatchObject({ unit: null, scale: 1000, valueClass: 'vendor_formula_index' });
    expect(METRIC_REGISTRY.metabolic_age).toMatchObject({ unit: null, scale: 1 });
  });

  it('rejects unknown kinds instead of inventing metrics', () => {
    expect(isMetricKind('blood_pressure')).toBe(false);
    expect(isMetricKind('weight')).toBe(true);
    expect(metricDef('blood_pressure')).toBeNull();
    expect(metricDef('weight')?.label).toBe('Weight');
  });

  it('labels provenance classes without raw identifiers', () => {
    expect(valueClassLabel('direct')).toContain('Measured');
    expect(valueClassLabel('client_calculated')).toContain('Calculated');
    expect(valueClassLabel('vendor_formula_index')).toContain('index');
    expect(valueClassLabel('???')).toBe('Source not recorded');
    expect(presenceLabel('sentinel_missing')).toContain('No reading');
    expect(presenceLabel('missing')).toBe('Not reported');
  });
});

describe('exact decimal formatting', () => {
  it('formats scaled integers, trimming only redundant zeros', () => {
    expect(formatScaledValue(82340, 1000)).toBe('82.34');
    expect(formatScaledValue(72000, 1000)).toBe('72');
    expect(formatScaledValue(72500, 1000)).toBe('72.5');
    expect(formatScaledValue(5, 1000)).toBe('0.01');
    expect(formatScaledValue(5125, 10)).toBe('512.5');
    expect(formatScaledValue(31, 1)).toBe('31');
    expect(formatScaledValue(-1500, 1000)).toBe('-1.5');
    expect(formatScaledValue(0, 1000)).toBe('0');
  });

  it('caps display at two decimal places (half-up, integer arithmetic)', () => {
    expect(formatScaledValue(31294, 1000)).toBe('31.29');
    expect(formatScaledValue(70904, 1000)).toBe('70.9');
    expect(formatScaledValue(103200, 1000)).toBe('103.2');
    expect(formatScaledValue(99999, 1000)).toBe('100');
    expect(formatScaledValue(2345, 1000)).toBe('2.35');
    expect(formatScaledValue(2335, 1000)).toBe('2.34');
    expect(formatScaledValue(-2345, 1000)).toBe('-2.35');
    expect(formatDecimalText('31.294')).toBe('31.29');
    expect(formatDecimalText('2.345')).toBe('2.35');
    expect(formatDecimalText('0.004')).toBe('0');
  });

  it('returns null for absent or non-integer scaled values (missing is not zero)', () => {
    expect(formatScaledValue(null, 1000)).toBeNull();
    expect(formatScaledValue(undefined, 1000)).toBeNull();
    expect(formatScaledValue(1.5, 1000)).toBeNull();
  });

  it('formats delivered decimal text without changing its meaning', () => {
    expect(formatDecimalText('82.340')).toBe('82.34');
    expect(formatDecimalText('21.3750')).toBe('21.38');
    expect(formatDecimalText('72')).toBe('72');
    expect(formatDecimalText('-0.0')).toBe('0');
    expect(formatDecimalText('007.50')).toBe('7.5');
    expect(formatDecimalText('1e3')).toBeNull();
    expect(formatDecimalText('')).toBeNull();
    expect(formatDecimalText(null)).toBeNull();
    expect(formatDecimalText('12.3.4')).toBeNull();
  });

  it('computes signed scaled differences exactly', () => {
    expect(formatScaledDiff(82000, 82340, 1000)).toBe('-0.34');
    expect(formatScaledDiff(82500, 82000, 1000)).toBe('+0.5');
    expect(formatScaledDiff(82000, 82000, 1000)).toBe('0');
    expect(formatScaledDiff(null, 82000, 1000)).toBeNull();
  });

  it('renders metric values with canonical units, unitless indexes bare', () => {
    const weight = METRIC_REGISTRY.weight;
    expect(formatMetricScaled(weight, 82340)).toBe('82.34 kg');
    expect(formatMetricScaled(weight, null, '82.340')).toBe('82.34 kg');
    expect(formatMetricScaled(weight, null, null)).toBeNull();
    expect(formatMetricText(METRIC_REGISTRY.body_fat_percent, '21.3750')).toBe('21.38 %');
    expect(formatMetricText(METRIC_REGISTRY.visceral_fat_index, '7.2500')).toBe('7.25');
    expect(formatMetricText(METRIC_REGISTRY.metabolic_age, '31')).toBe('31');
  });
});
