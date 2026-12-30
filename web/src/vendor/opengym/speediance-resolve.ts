// The Speediance→openGym exercise map, vendored: the join between the
// machine's library and the catalogue openGym renders (owner decision
// 2026-12-30 — openGym is the render authority; the Speediance-verbatim name
// with an honest marker is the fallback, nothing drops).
//
// exercise-map.json is a byte copy of tools/speediance-cli/internal/opengym/
// exercise-map.json — the copy-on-regeneration story like the rest of this
// directory (the CLI's map pass regenerates it, the integration swap is a
// plain file replacement). Everything here reads the map by name and never
// hardcodes an entry, so a regenerated map lands without a code change.
//
// resolveExercise mirrors map.go's Lookup EXACTLY: the index key (LoadMapping:
// strings.ToLower(strings.TrimSpace(e.SpeedianceName))) and the query (Lookup:
// strings.ToLower(strings.TrimSpace(name))) are both lower-cased and
// edge-trimmed — nothing else. Divergences in punctuation and word shape were
// absorbed when the map was generated (the CLI's matcher pass), not at lookup
// time: "barbell deadlift" and "BARBELL DEADLIFT" find the entry, "Straight
// Leg Sit-Ups" finds nothing unless the map carries that spelling. (Go's
// strings.ToLower/strings.TrimSpace and JS's toLowerCase/trim agree on the
// ASCII names this map carries.)
//
// One deliberate deviation from map.go's index: LoadMapping leaves the
// null-id (custom) entries OUT of byName, because the CLI only ever looks up
// mappable names. The PWA renders customs too, so the index here keeps every
// entry and the tier rides the result — rendering marks customs instead of
// dropping them. Duplicate names resolve last-wins, like map.go's
// m.byName[key] = e (the shipped map's 10 duplicate keys carry identical ids).
//
// The id→catalogue join is web-side (map.go never joins: the CLI writes the
// id verbatim into the CSV and openGym's importer resolves it). The map's
// opengym_id is a number on the wire; the vendored catalogue's ids are
// zero-padded strings ("0027" — four digits below 10000, five as they are).
// A number joins verbatim or zero-padded to four digits; an id that joins
// nothing is stale and resolves to null.
import MAP from './exercise-map.json' with { type: 'json' };
import { EXIDX, imgSrc } from './exercises';
import type { Exercise } from './types/library';

/** One entry of the vendored map (the CLI's MapEntry, wire shape). */
export interface MapEntry {
  speediance_id: number;
  speediance_name: string;
  muscle: string;
  secondary_muscles?: string[];
  equipment?: string[];
  kind?: string;
  unilateral?: boolean;
  opengym_id: number | string | null;
  opengym_name: string;
  tier: string;
  note?: string;
}

/** How the mapping pass classified a name (map.go's tiers). Anything the map
 *  carries outside the three mappable tiers reads as custom. */
export type ResolveTier = 'exact' | 'near' | 'alias' | 'custom';

/** What resolveExercise answers: the catalogue row, the tier, and the map
 *  entry as shipped (names, note). `ex` is null on the custom tier — the map
 *  carries no id, openGym creates the exercise — and a name the map does not
 *  carry (or one whose id is stale) answers null outright. */
export interface ResolveResult {
  ex: Exercise | null;
  tier: ResolveTier;
  entry: MapEntry;
}

const ENTRIES = (MAP as { entries: MapEntry[] }).entries;

/** map.go's key on both sides: ToLower(TrimSpace(name)) — case-folded and
 *  edge-trimmed, nothing else (see the header). */
const keyOf = (name: string | null | undefined): string => String(name ?? '').toLowerCase().trim();

// The lookup index. Last write wins, like map.go's m.byName[key] = e.
const byName = new Map<string, MapEntry>();
for (const entry of ENTRIES) {
  const key = keyOf(entry.speediance_name);
  if (key) byName.set(key, entry);
}

const MAPPABLE_TIERS: string[] = ['exact', 'near', 'alias'];

/** The catalogue row an opengym_id names, or null: verbatim, then the
 *  catalogue's own zero-padding for ids below 10000 ("27" → "0027"). The
 *  shipped map joins on both forms with nothing stale (verified 2026-12-30:
 *  464 verbatim + 297 padded, 0 missing). */
const catalogueRow = (id: number | string | null | undefined): Exercise | null => {
  const raw = typeof id === 'number'
    ? (Number.isInteger(id) ? String(id) : '')
    : typeof id === 'string' ? id.trim() : '';
  if (!raw) return null;
  const padded = /^\d{1,3}$/.test(raw) ? raw.padStart(4, '0') : null;
  return EXIDX[raw] ?? (padded ? EXIDX[padded] : undefined) ?? null;
};

/**
 * The exercise a Speediance exercise name (a history/plan/library row's name)
 * maps to: the vendored catalogue row with the mapping tier, or null when the
 * name is unmapped, its id is stale (not in the catalogue) or unusable. The
 * custom tier answers { ex: null, tier: 'custom', entry } — rendering marks
 * it, nothing drops.
 */
export function resolveExercise(speedianceName: string | null | undefined): ResolveResult | null {
  const entry = byName.get(keyOf(speedianceName));
  if (!entry) return null;
  const tier: ResolveTier = MAPPABLE_TIERS.includes(entry.tier) ? (entry.tier as ResolveTier) : 'custom';
  const ex = entry.opengym_id == null ? null : catalogueRow(entry.opengym_id);
  // A mapped id that joins nothing is stale: the row falls back like a miss.
  if (entry.opengym_id != null && !ex) return null;
  return { ex, tier: ex ? tier : 'custom', entry };
}

// The openGym plane serves the exercise media (ADR 0022/0025: the training
// plane lives at opengym.juancasa.party; the PWA is another origin, and the
// vendored imgSrc paths are same-origin-relative). A build can point the
// media somewhere else, the way VITE_IMG_BASE/VITE_GIF_BASE do; `import.meta.env`
// is undefined in plain Node, hence the guard — the vendor's own pattern
// (exercises.ts, media-prefetch.js).
const ENV = import.meta.env || {};
const OG_MEDIA_ORIGIN = String(ENV.VITE_OGYM_ORIGIN || 'https://opengym.juancasa.party').replace(/\/+$/, '');

/**
 * A vendored media path (exercise-media/still/…) as an absolute openGym URL
 * the PWA can load cross-origin; an already-absolute src passes through.
 */
export const ogMediaUrl = (src: string): string =>
  !src ? src : /^(https?:)?\/\//i.test(src) ? src : `${OG_MEDIA_ORIGIN}/${src.replace(/^\/+/, '')}`;

/** The still of a catalogue row: the vendored imgSrc (stills only — the
 *  animated clips come later), on the openGym origin. */
export const stillOf = (ex: Exercise, figure?: string | null): string => ogMediaUrl(imgSrc(ex, figure));
