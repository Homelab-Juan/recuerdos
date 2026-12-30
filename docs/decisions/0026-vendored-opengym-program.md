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

## Record — landed 2026-12-29

Every slice landed the day the ADR was accepted. The commits, in order:

| Slice | Ships | Commit |
|---|---|---|
| S0 | this ADR + the DECISIONS row | `afac0e39` |
| S1 | the vendored lib + generated catalogue behind a dynamic import; the sync script | `79562ecf` |
| S2 | the Go engine: document storage + write semantics + session routes + the CLI history-writer target + the one-shot pod migration + the engine→pod mirror | `7c1d6cd5` |
| S3a | workout history reads the engine document | `4068dfc6` |
| S3b | the log flow writes the document | `0d758014` |
| S3c | the dashboard: their lib computes, Mantine paints | `a342d543` |
| S3d | the week & routines editor writes the document | `494f85cd` |
| S3e | the weigh-in card reads the document | `35458dd1` |
| S3-end | the pod mirror + startup seed retire (the pod document froze at the seed it received, rev 11) | `f3f089b7` |
| S4 | the coach pipeline ported, not proxied (Go) | `dcb6e304` |
| S4a | the proposal-card UX over the coach's contract | `82320c05` |
| S4b | the adapt trigger from today's session | `c93dc089` |
| S5 | `opengym-plan --engine` (`3051e33d`); the feed follows the engine + the pod seams retire (`94fcde9e`); the iframe section retires + the Weight-feed card recopy (`9c82808e`); docs (`3f82351b`, `a8aa026d`) |

**Rollouts** (DEPLOYMENT_AND_OPERATIONS.md carries each record): S0–S3d as
`sha-4adaa2b` (seeded rev 11); S4 as `sha-f3f089b` — the coach live behind
pyroclast after one homelab fix (Juan-PC's ufw had no 8083 rule; the cluster's
requests were a blackhole until it did — production warmup now logs `prefix
cached`, debrief 8 s, review 10 s); S5 close-out as `sha-3f82351`
(rolloutVersion 4, the pin the live app runs).

**The pod's retirement**, per D5's split: the server seams at S3-end, the app
itself at S5's close-out — one-shot velero backup
`opengym-retirement-20261229` first (its document had frozen at the seed; its
events were mirrored; its users died with the iframe), then the app + chart
deleted (argocd-apps-k8s `ee3b861`) and the gateway allow dropped
(argocd-infra-k8s `5e26229`). Verified after rollout: the namespace gone, the
webhook route 404, the feed route live on its engine target (401
unauthenticated), `coach configured` + warmup cached on startup.

**Landed beside this record:** the MCP tool surface on the engine (D6's
deferral, taken up as S5a) — the 13-read/6-write catalog ported onto
`ToolRegistry` over the document (`79bda0bb`: the vendored EXDB as the
catalogue, the {data, completeness} envelope like every domain registry,
positive allowlist, every tool exercised end to end on a seeded document)
and wired into the AI service as `ai.OpenGymToolProvider` (`30e75a00`).
The sync gate regenerates the catalogue on every data refresh
(`87878252`). The write tools' exposure belongs to the orchestrator's
proposal-and-confirmation design (S5b), not to the registry.

**Owner-side after the program:** hard-reload the PWA (the Training domain is
now summary/workouts/plans/coach/settings; the settings' Weight feed syncs
openScale weights into the document), and reconnect the Speediance PWA.

## Record — the walker audit and slices A/B/C (landed 2026-12-30)

The first click-around audit — a subagent walking the app as a first-time
user against a fresh database, 15 findings mirrored in `walker-shots/` —
converged with a production tour of the owner's own data on one family of
defects: the UI telling lies. A crash hiding the whole dashboard in
production since S3c (`recoveryHint` returns ONE hint; the page cast it to
an array); a bare `{}` handed to the vendored lib on a fresh profile, where
`S.workouts.filter` and `S.week![d]` crash; history in insertion order
against the engine's newest-first contract; a coach answering "unknown API
route" while its own log claimed 503s; machine copy (ADR ids, slugs, CLI
commands, "1 of 0") on owner-facing cards; unnamed dialog close buttons and
a keyboard-unreachable password toggle.

| Slice | Ships | Commit |
|---|---|---|
| A | truth-telling: the hint wrap, the shaped lib boundary (the engine's `shapedState`, mirrored), newest-first history at facade and paint layer, the coach-unconfigured door (the handler is always built; routes answer 503 human; the panel says so), copy truths, a11y naming, sheet errors inside the sheet | `dbde1e55`, `45a84279` |
| S3f | the muscle body map: upstream `body-geometry`/`body-paths` vendored, a house-theme port with the l0–l4 ramp on the accent tokens, one button per muscle, the read-only map announced as ONE sentence, geometry lazy-loaded out of the shell | `e8ce68fd` |
| S5b | the orchestrator: the router plans the openGym surface — reads answer in the ask path, the six writes become a proposal through the S4 decision door; main.go joins both ends to ONE registry | `6cb016ed`, `6d81806c` |

**Landed extras:** the mobile Training FAB (walker #12, taken as a product
call — the Workouts page registers the Log-a-set action through the shell's
PrimaryAction seam, so mobile carries the same action as the desktop header
button; `8d421297`), and both xhigh reviews' fix rounds, every finding
applied: B's (`c237ce79` — the l0 color-mix fallback, the focus ring, the
retryable geometry fetch, the spec's imported date helper) and C's
(`ceee578f`, `14e3817e` — the saved:false payload stop with its typed 409,
the router's labelled delete-without-confirm refusal, the cross-seam
ask→resolve→document pin, `selectionRows` out to tested ground,
`aria-pressed` on the decision buttons, the labelled degradation when no
card is waiting).

**Emulated tests, not memories:** the audit's findings are pinned —
`web/e2e/training.spec.ts` (fresh-document truth, newest-first + volume
math, dialog validation + named close, human login wording, keyboard-only
login, the coach-unconfigured door, the mobile tab bar + the Training FAB,
in-sheet empty-state guidance, session durability, and the body map's ramp +
sentence). The gates that guard them: gofmt/vet/`go test` 12/12 packages,
`tsc`/eslint/3584 unit tests, training-e2e 10/10, shell/auth/finance e2e
green on the union.

**Deferred, with reasons:** the plans editor's hand-edited JSON (S3d's
shape; a picker is a future slice); NumberInput's +/− chevrons stay
`aria-hidden` by Mantine's own design (the input steps with arrow keys);
non-target muscle shading on the map (the 13 targets `weeklyMuscleSets`
exposes stay; the ramp is relative to the hardest-worked muscle).


