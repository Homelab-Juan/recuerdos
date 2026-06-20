import { t } from '@/i18n';

export function optionLabel(domain: 'medication' | 'effects' | 'measurements' | 'injection_sites', value: string): string {
  return t(`${domain}.${value}`);
}

export function formatDate(dayKey: string): string {
  const d = new Date(`${dayKey}T12:00:00`);
  if (Number.isNaN(d.getTime())) return dayKey;
  return d.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
}

export function formatDateTime(timestamp: number): string {
  const d = new Date(timestamp);
  if (Number.isNaN(d.getTime())) return '';
  const datePart = d.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
  const timePart = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false });
  return `${datePart} - ${timePart}`;
}

export function measurementCountLabel(count: number): string {
  const key = count === 1 ? 'health.history_measurement_count_one' : 'health.history_measurement_count_other';
  return `${count} ${t(key)}`;
}

export function healthMeasurementTypeLabel(type: 'blood_pressure' | 'glucose'): string {
  return type === 'blood_pressure'
    ? t('health.measurement_type_blood_pressure')
    : t('health.measurement_type_glucose');
}

export function formatHealthMeasurementValue(entry: {
  type: 'blood_pressure' | 'glucose';
  values: Record<string, number | undefined>;
  unit: string;
}): string {
  if (entry.type === 'blood_pressure') {
    return `${entry.values.systolic ?? '--'}/${entry.values.diastolic ?? '--'} ${entry.unit}`;
  }
  return `${entry.values.glucose ?? '--'} ${entry.unit}`;
}
