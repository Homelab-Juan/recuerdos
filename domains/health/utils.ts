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
  return `${count} ${count === 1 ? 'measurement' : 'measurements'}`;
}

export function healthMeasurementTypeLabel(type: 'blood_pressure' | 'glucose'): string {
  // This would use t() in actual usage, but keeping it here for type safety
  return type === 'blood_pressure' ? 'Blood Pressure' : 'Blood Glucose';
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
