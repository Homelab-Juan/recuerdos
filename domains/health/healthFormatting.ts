import { t } from '@/i18n';
import { dayKeyToDate } from '@/shared/utils/dateUtils';

export function optionLabel(domain: 'medication' | 'effects' | 'measurements' | 'injection_sites', value: string): string {
  // Fall back to the raw value on a dictionary miss: t() returns the key
  // path itself, which used to leak prefixes like "medication.<CustomName>"
  // for custom user-entered names (audit #12).
  const key = `${domain}.${value}`;
  const label = t(key);
  return label === key ? value : label;
}

/**
 * Locale-aware short date that always includes the calendar year.
 * Some RN/web ICU builds drop `year` from `format()` even when requested;
 * assemble from parts and fall back to getFullYear() when needed.
 */
export function formatDate(dayKey: string): string {
  if (typeof dayKey !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) {
    return dayKey;
  }
  const d = dayKeyToDate(dayKey);
  if (Number.isNaN(d.getTime())) return dayKey;

  const year = String(d.getFullYear());
  try {
    const parts = new Intl.DateTimeFormat(undefined, {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    }).formatToParts(d);
    const yearPart = parts.find((part) => part.type === 'year')?.value?.trim();
    if (yearPart) {
      return parts.map((part) => part.value).join('');
    }

    const monthDay = new Intl.DateTimeFormat(undefined, {
      day: '2-digit',
      month: 'short',
    }).format(d);
    return `${monthDay.replace(/[,\s]+$/u, '')}, ${year}`;
  } catch {
    try {
      const monthDay = new Intl.DateTimeFormat(undefined, {
        day: '2-digit',
        month: 'short',
      }).format(d);
      return `${monthDay.replace(/[,\s]+$/u, '')}, ${year}`;
    } catch {
      return dayKey;
    }
  }
}

export function formatDateTime(timestamp: number): string {
  const d = new Date(timestamp);
  if (Number.isNaN(d.getTime())) return '';
  const year = String(d.getFullYear());
  try {
    const dateParts = new Intl.DateTimeFormat(undefined, {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    }).formatToParts(d);
    const yearPart = dateParts.find((part) => part.type === 'year')?.value?.trim();
    const datePart = yearPart
      ? dateParts.map((part) => part.value).join('')
      : `${new Intl.DateTimeFormat(undefined, { day: '2-digit', month: 'short' })
          .format(d)
          .replace(/[,\s]+$/u, '')}, ${year}`;
    const timePart = new Intl.DateTimeFormat(undefined, {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(d);
    return `${datePart} - ${timePart}`;
  } catch {
    return '';
  }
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
