import { useEffect, useState, type KeyboardEvent } from 'react';
import { regionLevel } from '../vendor/opengym/body-geometry-level';
import type { MuscleWeights } from '../vendor/opengym/types/library';

/**
 * ADR 0026 S3f — the muscle body map, ported from openGym's BodyMap.jsx
 * (v1.4.7) onto the house theme: front + back SVG bodies, every muscle
 * shaded by how hard it was worked this week.
 *
 * Upstream's two load-bearing ideas survive the port:
 *
 * 1. ONE BUTTON PER MUSCLE, not fourteen. A muscle is drawn as several
 *    shapes (two forearms, six serratus slips, and again on the back);
 *    every one takes a tap, but only the first is the button a keyboard
 *    and a screen reader meet — the map has one "Forearms", not fourteen.
 *    With no tap handler there is no button to name, so the read-only map
 *    announces itself as ONE sentence (the worked muscles, most-worked
 *    first) and the shapes are never announced at all.
 *
 * 2. THE RAMP IS A BALANCE. Shading is relative to the hardest-worked
 *    muscle in the same load (levelsOf, vendored), so it always reads as
 *    "more accent = more training" against your own week, never as an
 *    absolute grade — and the five steps ride the house accent tokens
 *    (theme.css), not upstream's CSS.
 *
 * What changes is the plumbing: upstream imports the muscle model and the
 * ~90 KB geometry eagerly; here both load lazily, like the 1.2 MB
 * catalogue chunk (load.ts's S1 boundary) — TrainingPage ships in the main
 * bundle, so nothing vendored may ride along with it. Until they land the
 * component renders a reserved placeholder, so nothing below jumps.
 */

/** One view of a body (front or back): a viewBox plus the path list per
 *  body part. `blend` comes from body-geometry.js — where a view has no
 *  path of a shoulder head of its own, the head shades with the side delts
 *  too. Vendored untyped JS; typed here, at the seam. */
interface BodyView {
  vb: string;
  p: Record<string, string[]>;
  blend?: Record<string, string[]>;
}

interface BodyGeometry {
  front: BodyView;
  back: BodyView;
}

/** The muscle model (vendor/opengym/muscles.ts) as far as the map uses it:
 *  which muscles exist and in which order, the silhouette parts that never
 *  take a heat colour, their display names, the shade levels and the
 *  worked-first order. */
interface MuscleModel {
  MUSCLES: string[];
  INERT: string[];
  MUSCLE_NAME: Record<string, string>;
  levelsOf(load: MuscleWeights): Record<string, number>;
  rankOf(load: MuscleWeights): { worked: string[]; missed: string[] };
}

interface BodyModel {
  paths: Record<string, BodyGeometry>;
  mus: MuscleModel;
}

// The geometry is ~90 KB and the muscle model drags the catalogue chunk with
// it, and only some screens show a map — so both load on first render, in
// one shared promise, like every other vendored module behind load.ts. The
// dashboard's own muscle-targets() import reaches the same chunk, so in
// practice the model is usually already there when a map mounts.
let CACHE: BodyModel | null = null;
let PENDING: Promise<BodyModel> | null = null;

function useBodyModel(): BodyModel | null {
  const [model, setModel] = useState<BodyModel | null>(CACHE);
  useEffect(() => {
    if (CACHE) return;
    let alive = true;
    PENDING =
      PENDING ||
      Promise.all([import('../vendor/opengym/body-geometry'), import('../vendor/opengym/muscles')]).then(
        ([geo, mus]) => {
          CACHE = { paths: geo.default as Record<string, BodyGeometry>, mus };
          return CACHE;
        },
      );
    PENDING.then((m) => { if (alive) setModel(m); }).catch(() => {
      // Retryable: one failed geometry fetch must not poison the page's
      // lifetime (upstream carries the same shape; this does not).
      PENDING = null;
      /* the placeholder keeps its height; the summary text carries on */
    });
    return () => { alive = false; };
  }, []);
  return model;
}

/* --------------------------------------------------------------------- */
/* The shade ramp — the level→shade decision, as one pure function.       */

/** Accent mixes for l1–l3, upstream's own steps (index.css .bm-m.l1…l3:
 *  32/56/78 %); l4 is the accent itself and l0 the untrained base. */
export const SHADE_MIXES = [32, 56, 78] as const;

/** The untrained-muscle base: a whisper of the text colour on the surface,
 *  never a fixed grey — upstream's lesson is that pinned to a surface token
 *  the body was all but invisible on a white card. */
export const BM_BASE = 'color-mix(in srgb, var(--rz-text) 11%, var(--rz-surface))';

/** The silhouette (head, hair, neck, hands, feet, knees, ankles): drawn,
 *  never shaded — they carry no training load. */
export const BM_SILHOUETTE = 'color-mix(in srgb, var(--rz-text) 18%, var(--rz-surface))';

/**
 * A weekly-sets level (0–4, from levelsOf) to the house shade that paints
 * it: l0 the untrained base, l1–l3 the accent mixed into it at 32/56/78 %,
 * l4 the domain accent itself. The container sets --rz-bm-base (BM_BASE),
 * so both colour schemes follow [data-domain]'s accent with no hex in a
 * component (DESIGN.md §3). Pure on purpose — BodyMap.test.ts pins the
 * ramp without a DOM.
 */
export function bodyShade(level: number): string {
  const l = Number.isFinite(level) ? Math.max(0, Math.min(4, Math.round(level))) : 0;
  if (l <= 0) return 'var(--rz-bm-base)';
  if (l >= 4) return 'var(--rz-accent)';
  return `color-mix(in srgb, var(--rz-accent) ${SHADE_MIXES[l - 1]}%, var(--rz-bm-base))`;
}

/* --------------------------------------------------------------------- */

// `selected`: one muscle, or several (the explorer's filter, upstream #885).
const isSel = (selected: string | string[] | undefined, slug: string): boolean =>
  Array.isArray(selected) ? selected.includes(slug) : selected === slug;

// The strokes live in classes, not inline styles: an inline stroke
// outranks the scoped sheet, and the tappable map's :focus-visible ring
// is a class rule (review of e8ce68fd, finding 2).
const SEL_CLASS = 'rz-bm-sel';

/** One view (front or back). See the file header for the one-button-per-
 *  muscle pattern; `silent` names the muscles the other view already names.
 *  `heard` is the single shape that carries the button, the keyboard and
 *  the accessible name — the rest of the muscle's shapes are decoration
 *  that still takes a tap. */
function View({
  view, levels, mus, onMuscle, selected, silent, label, hide,
}: {
  view: BodyView;
  levels: Record<string, number>;
  mus: MuscleModel;
  onMuscle?: (slug: string) => void;
  selected?: string | string[];
  silent?: (slug: string) => boolean;
  label?: string;
  hide?: boolean;
}) {
  const heard = (slug: string, i: number): boolean => !!onMuscle && i === 0 && !silent?.(slug);
  const activate = (event: KeyboardEvent<SVGPathElement>, slug: string) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    if (event.key === ' ') event.preventDefault();
    onMuscle?.(slug);
  };
  return (
    <svg
      className="rz-bm-v"
      viewBox={view.vb}
      role={onMuscle ? 'group' : 'img'}
      aria-label={label}
      aria-hidden={hide ? 'true' : undefined}
      style={{ flex: 1, minWidth: 0, height: 'auto', maxHeight: 'min(46vh, 340px)' }}
    >
      {mus.INERT.map((slug) =>
        (view.p[slug] || []).map((d, i) => (
          <path key={slug + i} className="rz-bm-sil" d={d} style={{ fill: BM_SILHOUETTE }} />
        )),
      )}
      {mus.MUSCLES.map((slug) =>
        (view.p[slug] || []).map((d, i) => {
          // The blended level: a shoulder head shades with the side delts
          // where this view has no head of its own (body-geometry's blend).
          const level = regionLevel(levels, slug, view);
          const sel = isSel(selected, slug);
          const button = heard(slug, i);
          return (
            <path
              key={slug + i}
              className={sel ? `rz-bm-m ${SEL_CLASS}` : 'rz-bm-m'}
              d={d}
              data-muscle={slug}
              data-level={level}
              style={{ fill: bodyShade(level) }}
              onClick={onMuscle ? () => onMuscle(slug) : undefined}
              onKeyDown={button ? (event) => activate(event, slug) : undefined}
              role={button ? 'button' : undefined}
              tabIndex={button ? 0 : undefined}
              aria-label={button ? (mus.MUSCLE_NAME[slug] ?? slug) : undefined}
              aria-pressed={button ? isSel(selected, slug) : undefined}
              aria-hidden={button ? undefined : 'true'}
            >
              <title>{mus.MUSCLE_NAME[slug] ?? slug}</title>
            </path>
          );
        }),
      )}
    </svg>
  );
}

/** The map's CSS: what inline styles cannot say (the focus ring, the
 *  tappable cursor, the reduced-motion guard, the strokes — an inline
 *  stroke would outrank this sheet) plus upstream's own safety net:
 *  Safari before 16.2 has no color-mix(), so there the ramp falls back to
 *  flat token steps keyed off data-level (index.css's @supports block, in
 *  house tokens). The untrained base lives HERE, not in an inline custom
 *  property: a custom property parses anywhere, so an inline
 *  --rz-bm-base would survive the cascade on old Safari and die at
 *  computed-value time (black fills); the class rule below lets the
 *  @supports override win (review of e8ce68fd, finding 1). */
function BodyMapStyle({ tappable }: { tappable: boolean }) {
  return (
    <style>{`
.rz-bm{--rz-bm-base:${BM_BASE}}
.rz-bm-m{transition:fill 160ms ease;stroke:var(--rz-surface);stroke-width:2.5;stroke-linejoin:round}
.rz-bm-m.${SEL_CLASS}{stroke:var(--rz-text-soft);stroke-width:7}
.rz-bm-sil{stroke:var(--rz-surface);stroke-width:2.5;stroke-linejoin:round}
@media (prefers-reduced-motion: reduce){.rz-bm-m{transition:none}}
${tappable
  ? '.rz-bm-tappable .rz-bm-m{cursor:pointer}\n.rz-bm-tappable .rz-bm-m:focus-visible{outline:none;stroke:var(--rz-text-soft);stroke-width:7;filter:drop-shadow(0 0 2px var(--rz-surface))}\n'
  : ''}
@supports not (color: color-mix(in srgb, red 50%, blue)){
.rz-bm{--rz-bm-base:var(--rz-surface-2)}
.rz-bm-m{fill:var(--rz-surface-2)}
.rz-bm-m[data-level="1"]{fill:var(--rz-border)}
.rz-bm-m[data-level="2"]{fill:var(--rz-text-muted)}
.rz-bm-m[data-level="3"]{fill:var(--rz-text-soft)}
.rz-bm-m[data-level="4"]{fill:var(--rz-accent)}
.rz-bm-sil{fill:var(--rz-border)}
}
`}</style>
  );
}

export interface BodyMapProps {
  /** Effective working sets per muscle slug — the dashboard folds its
   *  weeklyMuscleSets rows ({ slug, sets, … }) into { slug: sets }. */
  load: MuscleWeights;
  /** The muscle list the picture stands for, most-worked first. A caller's
   *  ordered list wins; without one the map derives rankOf(load).worked
   *  from `load` itself. Only a read-only map reads it out — a tappable
   *  one already names every muscle as its own button. */
  hits?: string[];
  /** A muscle tap (upstream: the exercise explorer's filter). Absent = the
   *  read-only map, announced as one sentence. */
  onMuscle?: (slug: string) => void;
  /** The selected muscle(s), for the explorer's filter (upstream #885). */
  selected?: string | string[];
  /** Which body's geometry to draw; an unknown body falls back to the
   *  male view (upstream's contract). */
  body?: string;
  /** data-testid for the container (the e2e pin). */
  testId?: string;
}

/**
 * <BodyMap load={{ chest: 5, … }} /> — the front and back of a body, each
 * muscle shaded by how hard it was worked. Shading is relative to the
 * hardest-worked muscle in the same load, so it always reads as a balance.
 * Read-only (no `onMuscle`): the picture is announced as ONE sentence —
 * the worked muscles, most-worked first — and a key that is not a muscle
 * is dropped rather than read out as "undefined".
 */
export function BodyMap({ load, hits, onMuscle, selected, body = 'male', testId }: BodyMapProps) {
  const model = useBodyModel();
  const g = model ? model.paths[body] || model.paths.male : null;
  const levels = model ? model.mus.levelsOf(load || {}) : null;
  // The order the caller gave is the message (most worked first), so it is
  // kept; an unknown key is dropped rather than read out as "undefined".
  const named =
    !model || onMuscle
      ? ''
      : (hits ?? model.mus.rankOf(load || {}).worked)
          .filter((m) => model.mus.MUSCLES.includes(m))
          .map((m) => model.mus.MUSCLE_NAME[m] ?? m)
          .join(', ');
  return (
    <div
      data-testid={testId}
      className={onMuscle ? 'rz-bm rz-bm-tappable' : 'rz-bm'}
      style={{
        display: 'flex',
        gap: 6,
        justifyContent: 'center',
        alignItems: 'flex-start',
      }}
    >
      <BodyMapStyle tappable={!!onMuscle} />
      {g && levels && model ? (
        <>
          <View
            view={g.front} levels={levels} mus={model.mus}
            onMuscle={onMuscle} selected={selected}
            label={named || undefined} hide={!onMuscle && !named}
          />
          {/* One body, not two loads: the back view adds shapes, never
              muscles the front lacks — so it never re-announces them. */}
          <View
            view={g.back} levels={levels} mus={model.mus}
            onMuscle={onMuscle} selected={selected}
            silent={(slug) => !!g.front.p[slug]?.length} hide={!onMuscle}
          />
        </>
      ) : (
        // Holds the space while the geometry loads (upstream's .bm-ph):
        // nothing below jumps on arrival.
        <div aria-hidden="true" style={{ height: 200 }} />
      )}
    </div>
  );
}
