/**
 * M10.9 timestamp helpers. Rules (milestone §10):
 * - `measuredAtUtc` is a canonical UTC instant: rendered in the
 *   viewer's own timezone via Intl, with the zone offset named, so
 *   the conversion is explicit — never silently relabelled.
 * - `measuredLocal` is verbatim recorded wall-clock text with no zone
 *   inside it: it is formatted from its components only. It is NEVER
 *   fed to `new Date(...)`, which would reinterpret it in the
 *   viewer's timezone and corrupt DST-ambiguous/gap times.
 * - When no UTC instant exists, the recorded local text is shown
 *   as-recorded with its recorded IANA zone, labelled as such.
 */

const MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

const LOCAL_RE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/;

/** Format recorded local wall-clock text from components ("15 Jan 2026, 07:30"). */
export function formatRecordedLocal(text: string | null | undefined): string | null {
  if (!text) return null;
  const m = LOCAL_RE.exec(text.trim());
  if (!m) return null;
  const [, y, mo, d, hh, mm, ss] = m;
  const month = MONTHS[Number(mo) - 1];
  if (!month) return null;
  const day = Number(d);
  const hour = Number(hh);
  const minute = Number(mm);
  if (day < 1 || day > 31 || hour > 23 || minute > 59 || (ss != null && Number(ss) > 59)) return null;
  return `${day} ${month} ${y}, ${hh}:${mm}`;
}

/** Parse a served UTC instant (RFC3339 with Z/offset). Null when invalid/absent. */
export function parseInstant(iso: string | null | undefined): Date | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  return new Date(t);
}

/** Render a UTC instant in the viewer's timezone, naming the offset. */
export function formatInstantInViewerZone(iso: string | null | undefined): string | null {
  const date = parseInstant(iso);
  if (!date) return null;
  return new Intl.DateTimeFormat(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'shortOffset',
  }).format(date);
}

export function formatDateInViewerZone(iso: string | null | undefined): string | null {
  const date = parseInstant(iso);
  if (!date) return null;
  return new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' }).format(date);
}

export function derivationNote(derivationStatus: string | null | undefined): string | null {
  switch (derivationStatus) {
    case 'dst_gap':
      return 'This recorded local time fell in a daylight-saving gap (the clock jumped forward), so no exact UTC instant was recorded.';
    case 'dst_ambiguous':
      return 'This recorded local time occurred twice when the clocks went back, so it is ambiguous.';
    case 'offset_mismatch':
      return 'The recorded timezone and UTC offset did not fully agree; the recorded local time is shown as reported.';
    case 'offset_timezone_mismatch':
      return 'The recorded timezone offset did not match the recorded zone; the recorded local time is shown as reported.';
    default:
      return null;
  }
}

export interface MeasurementTimeInput {
  measuredAtUtc: string | null;
  measuredLocal: string | null;
  measuredTimezone: string | null;
  derivationStatus?: string | null;
  ingestedAt?: string | null;
}

export interface MeasurementTimeDescription {
  primary: string;
  /** Recorded wall-clock context, when it adds information. */
  recorded?: string;
  note?: string;
}

/**
 * Describe an event's measurement time without ever reinterpreting
 * the recorded local text in the viewer's timezone.
 */
export function describeMeasurementTime(ev: MeasurementTimeInput): MeasurementTimeDescription {
  const localText = formatRecordedLocal(ev.measuredLocal);
  const note = derivationNote(ev.derivationStatus);
  const utc = formatInstantInViewerZone(ev.measuredAtUtc);
  if (utc) {
    const out: MeasurementTimeDescription = { primary: utc };
    if (localText && ev.measuredTimezone) {
      out.recorded = `Recorded ${localText} (${ev.measuredTimezone})`;
    }
    if (note) out.note = note;
    return out;
  }
  if (localText) {
    return {
      primary: ev.measuredTimezone ? `${localText} (${ev.measuredTimezone})` : `${localText} (local time as recorded)`,
      note: note ?? 'No UTC timestamp was recorded for this measurement; the recorded local time is shown as reported.',
    };
  }
  const ingested = formatInstantInViewerZone(ev.ingestedAt);
  return {
    primary: ingested ? `Received ${ingested}` : 'Measurement time unavailable',
    note: note ?? 'No measurement timestamp was recorded; the reception time is shown instead.',
  };
}
