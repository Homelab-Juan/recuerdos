import type { HealthEvent } from '@/lib/types/health';

/**
 * Flat, view-ready projection of `health_events`.
 *
 * This is a pure read projection: every point is one stored event value, in
 * `occurredAt` order. No smoothing, sampling, interpolation, or cross-unit
 * aggregation is applied. `health_events` is a typed union with per-type
 * payload shapes, so each populated tracker type is projected into its own
 * series and measurement fields keep their own unit — values are never
 * combined across units.
 */
export type TrendPoint = {
  occurredAt: number;
  dayKey: string;
  value: number;
};

export interface MeasurementSeries {
  field: string;
  unit: string;
  points: TrendPoint[];
}

export interface InjectionEntry {
  id: string;
  dayKey: string;
  occurredAt: number;
  medication: string;
  doseMg: number;
  site: string;
}

export interface HealthTrends {
  steps: TrendPoint[];
  weight: TrendPoint[];
  calories: TrendPoint[];
  measurements: MeasurementSeries[];
  injections: InjectionEntry[];
}

function dataAsRecord(data: unknown): Record<string, unknown> {
  return (data ?? {}) as Record<string, unknown>;
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

const MEASUREMENT_UNITS: Record<string, string> = {
  body_fat: '%',
};

const DEFAULT_MEASUREMENT_UNIT = 'cm';

export function measurementUnit(field: string): string {
  return MEASUREMENT_UNITS[field] ?? DEFAULT_MEASUREMENT_UNIT;
}

function healthMeasurementUnit(type: string, provided?: string): string {
  if (provided) return provided;
  if (type === 'glucose' || type === 'blood_glucose') return 'mg/dL';
  if (type === 'blood_pressure') return 'mmHg';
  return '';
}

export function buildHealthTrends(events: HealthEvent[]): HealthTrends {
  const steps: TrendPoint[] = [];
  const weight: TrendPoint[] = [];
  const calories: TrendPoint[] = [];
  const injections: InjectionEntry[] = [];
  const measurementMap = new Map<string, MeasurementSeries>();

  const pushMeasurement = (
    field: string,
    unit: string,
    point: TrendPoint,
  ): void => {
    const existing = measurementMap.get(field);
    if (existing) {
      existing.points.push(point);
    } else {
      measurementMap.set(field, { field, unit, points: [point] });
    }
  };

  const ordered = [...events].sort((a, b) => a.occurredAt - b.occurredAt);

  for (const event of ordered) {
    const data = dataAsRecord(event.data);
    const point = (value: number): TrendPoint => ({
      occurredAt: event.occurredAt,
      dayKey: event.dayKey,
      value,
    });

    switch (data.entryType) {
      case 'steps': {
        const value = finiteNumber(data.steps);
        if (value !== undefined) steps.push(point(value));
        break;
      }
      case 'weight': {
        const value = finiteNumber(data.weight);
        if (value !== undefined) weight.push(point(value));
        break;
      }
      case 'calories': {
        const value = finiteNumber(data.calories);
        if (value !== undefined) calories.push(point(value));
        break;
      }
      case 'measurements': {
        for (const [field, raw] of Object.entries(data)) {
          if (field === 'entryType' || field === 'note') continue;
          const value = finiteNumber(raw);
          if (value === undefined) continue;
          pushMeasurement(field, measurementUnit(field), point(value));
        }
        break;
      }
      case 'health': {
        const subType = nonEmptyString(data.subType);
        const payload = dataAsRecord(data.payload);
        if (subType === 'injection') {
          const doseMg = finiteNumber(payload.doseMg);
          if (doseMg === undefined) break;
          injections.push({
            id: event.id,
            dayKey: event.dayKey,
            occurredAt: event.occurredAt,
            medication: nonEmptyString(payload.medication) ?? '',
            doseMg,
            site: nonEmptyString(payload.site) ?? '',
          });
        } else if (
          subType === 'measurement' ||
          subType === 'blood_pressure' ||
          subType === 'blood_glucose'
        ) {
          const type = nonEmptyString(payload.type) ?? subType;
          const unit = healthMeasurementUnit(
            type,
            nonEmptyString(payload.unit),
          );
          const values = dataAsRecord(payload.values);
          for (const [key, raw] of Object.entries(values)) {
            const value = finiteNumber(raw);
            if (value === undefined) continue;
            pushMeasurement(`${type}.${key}`, unit, point(value));
          }
        }
        break;
      }
      default:
        break;
    }
  }

  return {
    steps,
    weight,
    calories,
    measurements: [...measurementMap.values()].sort((a, b) =>
      a.field.localeCompare(b.field),
    ),
    injections,
  };
}
