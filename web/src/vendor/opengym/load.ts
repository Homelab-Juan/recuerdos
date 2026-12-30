// ADR 0026 S1 — the dynamic-import boundary for the vendored openGym lib.
//
// The vendored catalogue is generated data: exercises-data.js alone is ~1.2 MB
// (5632 exercises + 922 aliases), and the lookup modules (exercises.ts, the
// muscle map, the i18n core) load with it. None of that belongs in the app
// shell — it loads when a gym screen opens, never before.
//
// Consumers import these accessors (or modules reached through them) instead of
// the vendor modules directly, so Vite splits the catalogue into its own lazy
// chunk. Anything the shell needs eagerly must not pass through here.
//
//   const { EXIDX, canonicalExId, allExercises } = await catalogue();
//   const { EXDB, EXALIAS } = await exerciseData();

/** The exercise catalogue and its lookups: EXIDX, canonicalExId, allExercises,
 *  CATALOGUE, matchExercise, byCategory/byEquipment, isCardio, … (exercises.ts). */
export async function catalogue() {
  return import('./exercises');
}

/** The generated data behind the catalogue: EXDB (5632 rows) and EXALIAS
 *  (922 alias mappings) — exercises-data.js. */
export async function exerciseData() {
  return import('./exercises-data');
}

/** The Speediance→openGym exercise map resolver (speediance-resolve.ts),
 *  merged with the catalogue module it joins against: resolveExercise,
 *  stillOf, ogMediaUrl beside EXIDX/imgSrc/figureOf — one namespace. The map
 *  itself is small, but EXIDX is the catalogue chunk, so this rides the same
 *  S1 lazy boundary (load.ts's rule: anything eager must not pass through
 *  here). */
export async function speedianceMap() {
  const [exercises, resolve] = await Promise.all([
    import('./exercises'),
    import('./speediance-resolve'),
  ]);
  return { ...exercises, ...resolve };
}

/** ADR 0026 S3c — the dashboard modules, behind the same lazy boundary:
 *  weekly muscle coverage + targets, the recovery stack (fatigue, hints,
 *  ready ETAs), the streak walk, and the planning tally. None of them
 *  belongs in the app shell; the dashboard awaits them on mount. */
export async function muscleTargets() {
  return import('./muscle-targets');
}

export async function recovery() {
  const [rec, hint, view] = await Promise.all([
    import('./recovery'),
    import('./recovery-hint'),
    import('./recovery-view'),
  ]);
  return { ...rec, ...hint, ...view };
}

export async function streak() {
  return import('./streak');
}

export async function planning() {
  const [queue, weekLeft] = await Promise.all([import('./queue'), import('./week-left')]);
  return { ...queue, ...weekLeft };
}

/** The weigh-in stack behind the same lazy boundary: daily aggregation,
 *  weekly series, rate-of-change and its corridor (ADR 0026 S3e). */
export async function weighIns() {
  const [weighIns, bodyweight] = await Promise.all([
    import('./weigh-ins'),
    import('./bodyweight'),
  ]);
  return { ...weighIns, ...bodyweight };
}

/** The planning stack (ADR 0026 S3d): effective weekday routines, override
 *  flags, next-training-day, and the per-exercise unit view of targets. */
export async function dayPlan() {
  const [dayPlan, exUnit] = await Promise.all([
    import('./history/day-plan'),
    import('./ex-unit'),
  ]);
  return { ...dayPlan, ...exUnit };
}
