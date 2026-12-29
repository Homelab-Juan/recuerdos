# ADR 0026 — The vendored openGym program: one app, one store, one AI

- **Status:** Accepted (owner 2026-12-29)
- **Extends:** ADR 0025 (embedded openGym + authority matrix); ADR 0022 (training plane)
- **Related:** ADR 0019 (AI foundation), ADR 0021 (Speediance publish), ADR 0016 (health)

## Context

ADR 0025 embedded openGym as a sidecar with owned seams at every edge — and
it worked: the plane renders inside the PWA, the feeds flow both ways, the
webhook receiver mirrors events. The owner's follow-up (2026-12-29) asked the
deeper question: why keep a second app at all? openGym's model, catalogue and
computed experiences ("body parts worked this week", "ready to train again")
are good; his UI and his AI are the house's; data should not live across two
apps. Three research reports (coach anatomy, lib vendor feasibility, feature
reuse inventory, all against v1.4.7) established the facts this ADR decides
on:

- openGym's domain intelligence is **client-side lib code** (~66k lines,
  catalogue included) with a pure-logic core that imports no React/zustand/CSS;
  their view layer is thin, bespoke CSS and a Capacitor shell; their API is
  ~17k lines of Node over per-profile JSON state documents.
- The experiences the owner loves are **lib functions**, not pod features:
  `muscle-targets.js weeklyMuscleSets` (weekly coverage vs MEV/MRV-style
  ranges), `recovery.ts fatigueOf` + `recovery-view.js` ("chest ready ~18 h"),
  `set-records.js` (PRs), `progression.ts` + `ex-unit.js viewTarget`
  (targets), `history/volume.ts` + `cardio-goals.js` (volume/cardio),
  `queue.ts`/`rotation.js`/`day-plan.ts` (planning), `weigh-ins.js`/
  `bodyweight.js` (trends). Their Home dashboard is composition over lib
  calls.
- Their Coach is a **server-owned job pipeline + client-owned propose→confirm
  apply layer**: allowlisted bounded payload (size-checked before billing),
  byte-identical per-task system prefixes for local-provider cache warmth,
  schema-constrained answers with one repair round, pending proposals with
  plan-hash staleness and per-change accept/reject + undo snapshots. Much of
  the shape already exists in the AI foundation (consent gate, validator with
  bounded repair, plan confirmation).
- The pod's remaining features sort cleanly: **port** (push tick, trainer
  share-log, checkin/nudge cadence), **retire** (Zepp watch relay — the owner
  wears an Apple Watch, not Zepp; Strava; device-link), **already ours**
  (OIDC → pyroclast, webhooks → E3 receiver, consent records, MCP tool
  surface).

## Decisions

### D1 — Vendor the lib, not the app

openGym's pure-logic lib (~60 files: catalogue + muscle map + i18n-core +
progression/ex-unit/units/backoff/supersets/import-export/muscles/recovery/
records/queue/rotation/weigh-ins/volume/cardio-goals + the types they need)
lands at `web/src/vendor/opengym/` with LICENSE + NOTICE carried as
attribution (AGPL accepted: personal project; exercise **media** stays out on
its own Gym-visual licence). Their React components, CSS, Capacitor shell and
Zustand glue are **not** vendored: the UI is rebuilt in Mantine/TanStack DB.
An explicit file allowlist in this ADR's trail is the boundary; boundary creep
(streak/starter/routine-library toward `api/coach/core`, `sync-stamps`, Icon)
is reviewed per slice.

### D2 — The store is their document, verbatim, owned by our engine

The openGym state document (workouts, routines, week, dayPlan, queue,
rotation, customEx, exWeights, sessionTargets, bodyweight, measurements,
muscleTargets, … plus `_rev`/`_wids`/sync stamps) is stored **as-is** in
Recuerdos' SQLite per principal; a Go engine enforces the write semantics
(revision, write-ids, merge-scoped, record filtering, sync stamps). Recuerdos
is the source of truth in the strongest sense: one store, one auth (the
Recuerdos identity; openGym profiles collapse into principals), one engine.
openGym's dependency shrinks to a forked schema, a vendored lib we own, and
optional release diffs. If normalized tables are ever wanted, they are a
migration of the same schema, not a fork.

### D3 — Upstream stays current by script, not by merge

`scripts/sync-opengym.mjs` refreshes the three generated catalogue data
files (`exercises-data.js`, `exercise-muscle-map.json`,
`catalogue-v13-ids.json`) at a pinned tag with their `build.mjs --check`
semantics as the diff gate; model/logic deltas port as diff-ADRs when they
matter; the vendored lib's own passing test subset re-runs on every sync as
the behavioural gate. Their CHANGELOG + `docs/AI_COACH.md` are the standing
coach-improvement feed.

### D4 — The coach is ported, not proxied

The Go engine grows the coach pipeline: single-flight job queue, pending +
history records, allowlisted payload builder, embedded prompt corpus
(system/user split for pyroclast's prefix cache), the compat ladder
(json_schema → json_object → plain), warmup ticker, cadence scheduler. The
apply layer (20-type closed change list, per-change accept/reject, undo
snapshots, plan-hash staleness) is **rewritten against our domain** — parity
fixtures pin the plan-hash semantics across the rewrite. The proposal-card
UX is built first: it carries most of their value. Their coach UI retires.

### D5 — Retirements

Zepp watch relay, Strava upload, device-link retire; the openGym pod (Node
API + SPA) is deleted at the end of S3, after a mirrored-read bridge keeps
the legacy UI live while our screens migrate (engine writes mirror into the
pod document while it lives). The Apple-HealthKit path (watch activity into
the household record) is a later open question, not a port of theirs; today's
watch/health rows keep their Speediance-cloud provenance in the document.

### D6 — Deferrals

Push notifications (rest-over + day reminder) defer to the native-iOS
horizon: the Go tick and VAPID stay portable to a native interface on this
backend. Household profiles beyond the 1:1 principal mapping defer until a
second person asks. MCP: the 13-read/6-write tool surface ports onto the
engine for pyroclast in S5.

### D7 — The slices

| Slice | Ships | Gate |
|---|---|---|
| S0 | this ADR + DECISIONS row | docs-check |
| S1 | vendored lib subset + their passing tests under our vitest; catalogue behind a dynamic import at our consumer boundary; the sync script | their domain-core tests green in our runner; bundle measured; typecheck/lint green |
| S2 | the Go engine: document storage + write semantics + session routes + CLI history-writer target + one-shot migration from the pod + engine→pod mirror | parity tests for the ported semantics; migration idempotent; routes behind identity+CSRF |
| S3 | Mantine screens: history+log → dashboard (coverage, ready-to-train, streak, week tally) → plan/week editor → weigh-ins; pod deleted | each screen over vendored lib + engine; e2e shell green |
| S4 | coach pipeline in Go + proposal-card UX + AI tools over the document | coach conversation end-to-end on pyroclast; parity fixtures |
| S5 | retirements done; MCP surface on the engine; release-sync cadence | one app, one store, one AI |

## Consequences

- The monorepo carries ~60 AGPL-copied files + their test subset; attribution
  files ride along; media excluded.
- Two design systems never meet: their JSX/CSS die with the pod; the house UI
  is Mantine from the first screen.
- The pod's dual-store window (S2–S3) is bridged by engine→pod mirroring, not
  by dual writes; the CLI history writer retargets to the engine route.
- Every slice commits independently; the authority matrix of ADR 0025 D1
  survives with one amendment: the training model is now openGym's document,
  owned by Recuerdos' engine (history source = M13, weight = openScale,
  machine = Speediance, unchanged).
