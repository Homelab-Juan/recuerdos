# Training domain discovery — Speediance data acquisition architecture (M10.0)

- **Status:** *Discovery complete; architecture **Proposed**.*
  This document defines what to build and why. **No implementation,
  migration, API change, or dependency was made.** The recommended
  architecture needs an owner decision (§12) and live-account verification
  (§10) before any ADR is Accepted.
  **M10.0.2 addendum (2026-12-12):** [ADR 0012](decisions/0012-canonical-training-domain-and-provider-neutral-architecture.md)
  now records the transport-independent principles as **Accepted**
  (canonical field-level authority, provider-neutral model, privacy/
  mapping, sync, offline posture) with the GMVoice transport
  conditional-Proposed (U-29). This amends §§1/12's "no ADR until
  U-29+V1/V2" gate for the principles only — see §14 below, which is
  the final-decision record and supersedes §§1/12 on that gate.
  Speediance authentication remains **not validated**; no live call
  was made in M10.0.2 either.
- **Date:** 2026-12-12 · **Task label:** M10.0 (Roadmap Milestone 8 is
  renamed by this discovery; see [ROADMAP.md](../ROADMAP.md)).
- **Companions:** [INTEGRATIONS.md](../INTEGRATIONS.md) (§7 records the
  outcome in the contract document),
  [DOMAIN_MODEL.md](../DOMAIN_MODEL.md) §5.1 (the pre-existing workout
  sketch this discovery supersedes in detail),
  [SECURITY_AND_PRIVACY.md](../SECURITY_AND_PRIVACY.md) (visibility),
  [AI_ARCHITECTURE.md](../AI_ARCHITECTURE.md) (future coach tools),
  [SPECIFICATION_REVIEW.md](SPECIFICATION_REVIEW.md) §3e (new U-items).
- **Product objective (changed):** Recuerdos becomes the place to see
  Speediance Gym Monster 2 training history, inspect workouts/exercises/
  sets/telemetry, understand progression and muscle-group distribution,
  and later ask an AI coach about that history. This is **not** a general
  GMVoice integration milestone. GMVoice stays an independent application
  (device gateway + its Coach); it is a candidate *data source*, nothing
  more. Recuerdos must remain fully usable if GMVoice is unavailable.

## 1. Executive recommendation

1. **Build a native, private Training domain in Recuerdos** (sessions →
   exercises → sets, optional telemetry/cardio summaries, exercise
   catalogue snapshots, user feedback). Recuerdos owns its normalized
   copy; the external source remains authoritative for its own records
   (INTEGRATIONS §1). Training records are **private to the mapped user
   by default** — never household-shared finance records (§6, §7).
2. **Preferred acquisition path — Option A, conditional:** GMVoice
   exposes a *narrow, versioned, read-only* history API (date-windowed
   session list + per-session detail + catalogue snapshot), because it
   already holds the per-user Speediance credentials and already fetches
   exactly this data live for its own Coach. **GMVoice cannot serve this
   today without change** (§3): its HTTP surface has no usable history
   endpoint (`/api/ai/data/sessions` is a stub returning `[]`), its Go
   parser drops most detail fields, and its training-cache tables are
   dormant. The change needed in GMVoice is small but real: revive the
   cache design its retired Python service had (§3, capability 9), widen
   the typed parser, add date-ranged reads, and add a scoped
   service credential. That is a separate GMVoice decision — this
   discovery does not authorize it.
3. **Fallback — Option B:** if GMVoice will not expose history, Recuerdos
   grows its own Speediance history connector (server-side, one curated
   client) with the *same* normalization and sync contract (§8). This
   duplicates credential custody and the fragile upstream client, so it
   is the fallback, not the default.
4. **Rejected for now:** Option C (separate acquisition service — unjustified
   operational overhead for a two-user homelab) and Option D as anything
   more than a manual journal (no verified vendor history export exists;
   §4.9).
5. **Synchronization must assume the upstream is weak:** the Speediance
   history feed is a date-range list with **no evidenced pagination, no
   cursor, and no per-session update timestamp**. The contract in §8
   therefore uses bounded windows, a rolling overlap tail, idempotent
   upsert by external ID, fetch-once details, and window-bounded
   tombstones — the same shape GMVoice's retired Python cache and the
   reference project independently converged on.
6. **Do not promise data the machine does not supply.** Per-rep telemetry,
   device scores and PR flags *do* exist upstream (§4) but are ragged,
   kind-dependent, and unit-ambiguous. §5 separates recorded measurements,
   parser-derived values, calculated statistics, user feedback, and future
   model interpretation. Several headline features (muscle distribution,
   volume trends, personal records) are **derived** and must be labelled
   with their derivation, units, and attribution assumptions.

**Decision needed (U-29):** owner approves Option A (ask GMVoice for the
narrow read-only history API) or Option B (Recuerdos-side connector).
Until then this architecture is *Proposed* and no ADR is opened.

## 2. Evidence and method

Everything below is from reading code and recorded fixtures. **No live
Speediance API request was made, no credential file was opened, no token
was used, and neither repository was modified during inspection.**

| Source | Identity verified 2026-12-12 |
|---|---|
| Recuerdos | branch `2.0`, HEAD `c2094c265294fb38eb13ab060e2c50f45f69bcd1`, clean tree at start and finish |
| GMVoice (`/home/juanr/Proyectos/gmvoice`) | branch **`main`**, HEAD `0f23661a265383cbbdac103c01f6c144c3df5ca8`, clean tree. The previously used branch `gm2-data-completeness` **does not exist** locally or on `origin` (its namesake commit `bf08c9e` is an ancestor of `main`); inspection used actual `main`. The Go rewrite (`6c790a2`, `c1f5458` "retire the Python AI and MCP trees", 2026-11-22) is the current architecture |
| Reference project | `labatt/speediance-smartgym-workout-manager`, shallow clone at `38fc21f` ("fix: Free Lift weights on kg accounts are no longer divided by 2.2"), read in `/tmp` only. Treated as a product/domain reference, **not** a dependency; no code copied |
| GMVoice fixtures | `gmvoice-web/testdata/contract/live_tool_outputs.json` (recorded `get_session_detail`/`get_calendar`/`get_heart_rate` outputs); retired Python recovered from git history (`c1f5458^`) and labelled as such where cited |
| Recuerdos implementation | `server/internal/{api,identity,finance,platform}`, migrations 00001–00004, `web/src/{App,finance,poc,auth}`; ADRs 0001/0006/0008/0009/0010/0011 |

Recuerdos patterns this design reuses (verified in code): Go `net/http`
mux with `GET|POST|PATCH …` patterns (`server/internal/api/server.go`),
principal seam `PrincipalFromRequest` (ADR 0006), server-derived
visibility in repository SQL (ADR 0009/0010), Goose migrations under
`server/internal/platform/migrations/`, integer-minor-unit discipline for
money (extended in §5 to loads), TanStack DB persisted collections with
stable IDs + bounded working sets (ADR 0011), Mantine-first UI
(no router today — `App.tsx` composes panels in one `AppShell`).

## 3. GMVoice capability matrix (evidence-based)

Legend: **Implemented** = works today · **Partial** = works but drops or
mislabels data · **Absent** = not in the current Go runtime · **Unknown**
= cannot be determined without a live call (none was made).

| # | Capability | Status | Evidence (current `main`) | Durable? | Accessible to another client today? | Enough for Recuerdos Training v1? |
|---|---|---|---|---|---|---|
| 1 | Completed workout/session history (list) | Partial | `speediance.Service.AthleteSnapshot` (`gmvoice-web/internal/speediance/core.go`) GETs `/api/mobile/v2/report/userTrainingDataRecord?startDate=2020-01-01&endDate=<today>` and maps rows to `HistoryEntry{Date,Title,TrainingID,Minutes,Volume,Calorie}` (`types.go`). Used only internally by Coach fact packs (`coach/factpacks.go`) | **No** — transient; refetched live per Coach turn. Tables `training_sessions`/`session_extras`/`cache_sync` exist in `store/migrations.go` (migration 005) but **no Go code reads or writes them** (grep-verified; only the schema test lists them). `InvalidateDay` is a no-op whose comment says "this transport intentionally keeps no day cache" | **No.** `GET /api/ai/data/sessions` exists (`ai/routes_extra.go`, `dataSessions`) but is a stub: it discards `days`/`limit` and always returns `[]`. The web client's expected `{unit,count,lastSyncedAt,sessions}` page type (`web/src/lib/api.ts:getTrainingSessions`) is not what the handler returns | Not as-is: no date-window parameter (fixed 2020→today), no HTTP exposure, nothing stored |
| 2 | Session metadata (external ID, title, type, start/end, duration, calories) | Partial | History map above truncates `startTime` to its first 10 chars (date only — time-of-day and timezone discarded). No `type`, no end time. `Session` struct (`types.go`) has `Date/Title/TrainingID/Minutes/Volume/Calorie/Type`, but `parseSessionPayload` for the list-shaped routes returns only `Exercises`, leaving metadata empty | No | No (Coach fact-pack text only, `coach/factpacks.go:formatHistory/formatSession`) | Partially: date, title, trainingId, duration (`trainingTime`/60 → float minutes!), `totalCapacity`, `calorie` are recoverable. Type/start-time/end are not carried by the Go types |
| 3 | Exercise-level data | Partial | `parseListExercises`/`parseFreeExercises` (`core.go`) produce `{Name, Kind, Sets, Skipped, SetLog}`. Drops upstream `actionLibraryGroupId`, `trainingPartId2`, scores, PR flags, `isUseDevice` (all present in the raw payload — §4) | No | No | Names + counts only. **No stable exercise identity** (name-string keying is exactly what the reference cache had to work around) |
| 4 | Set-level data (target/done reps, load, level, rest, completion, skipped) | Partial | `parseFinishedReps` keeps `finishedCount`→reps, `time`→seconds (for **all** kinds), load via `setLoad` (side-array max/sum, else `weights` max), `side`; skipped sets are counted then **dropped** from `SetLog`. Dropped upstream fields: `targetCount`, `level`, `breakTime` (rest), `leftCount/rightCount`, `distance/pace/spm`, `maxHeartRate`, `capacity` (all in the recorded fixture, §4). Carried in the retired Python parser (`speediance/parsing.py` @ `c1f5458^`) and in the Python-era golden fixture (`live_tool_outputs.json`: `targetReps`, `level`, `maxHeartRate`, `topWeight`, `volume`, `avgLoad`, `groupId` per set/exercise) — the Go port is strictly poorer | No | No | Done-reps + a derived load for reps-kind sets only. Target vs done, rest, level (Vita), and skipped-set detail are lost |
| 5 | Per-rep telemetry (power, rope speed, resistance, ROM, TUT) | Absent (typed model) | Upstream detail carries per-rep series (`leftWatts`, `leftRopeSpeeds`, `leftAmplitudes`, `leftFinishedTimes`, `leftWeights`, … — §4.4, fixture-verified). Go `setLoad` reduces weight series to a single max and discards everything else; retired Python did the same for strength sets (it kept per-point series only for rowing, §3.8) | No | No | No — needs parser work in GMVoice (Option A) or a fresh parser (Option B) |
| 6 | Machine quality scores & personal records | Absent | Upstream exercise objects carry `forceControlScore`, `amplitudeStableScore`, `bilateralBalanceScore`, `completionScore`, `actionRating`, `maxWeightPr`, `oneRepMaxPr`, `totalCapacityPr` (§4.4). Neither Go parser nor the Python canonical output retains them | No | No | No |
| 7 | Exercise catalogue & muscle-group metadata | Absent (runtime) | `MuscleBalance()` is a stub returning empty ratios + an explanatory note (`core.go`: "requires the exercise library… not available from the Speediance transport alone"). The Go rewrite plan (`docs/implementation/2026-11-22-go-phase-2-domain-reads.md`) explicitly dropped `catalog.py`/`exercises.py`/`history.py`/`progress.py` tool modules as import-only/dead. Catalogue IDs survive only incidentally in template writes (`writes.go` reads `groupId`/`actionLibraryId` from raw templates) | No (retired Python kept a file catalogue cache) | No | No — muscle distribution (a headline v1 feature) needs a catalogue source (§4.6) |
| 8 | Cardio / rowing session data | Absent (Go) | No `boatingSkiDataGraph`, cardio-summary, or rowing code in Go (grep-verified). `CalendarDay` even drops the fixture's `otherActivities`. The retired Python `parsing.py` had `derive_cardio_stats`, `intervals_from`, and full `rowing_telemetry` (per-point `power/pace/spm/resistance` + target bands) — dropped in the Go port | No | No | No |
| 9 | Historical synchronization / caching | Absent (Go) | Schema migrated (capability 1) but unused. The retired Python `services/session_cache.py` (@ `c1f5458^`) implemented exactly the needed design: append/upsert feed rows by `trainingId` (health imports by row fingerprint), fetch-once immutable details in `session_extras`, `cache_sync` windows, tail sync `[max(newest,today)−7d .. today]`, one scheduled fetch per read burst. The Go rewrite dropped the cache, not the schema | Was durable (Python); now **nothing** | Was `/api/ai/data/sessions` from cache; now stub (capability 1) | The design is proven and sitting in GMVoice's own git history — reviving it is the smallest Option-A change |
| 10 | Workout updates, deletion, reconciliation | Absent | No `updated_at`/revision handling anywhere (none is evidenced upstream, §4.1); no tombstones; every read is a fresh live fetch, so nothing can diverge or be reconciled | — | — | Must be designed (§8): window-bounded absence ⇒ tombstone |
| — | Templates (list/detail/publish/edit) | Implemented | `ListWorkouts`/`Workout` (`customTrainingTemplate/appPage`, `detailByCode`), approval-gated writes (`writes.go`) | n/a (upstream) | Coach UI only | Useful context (routine names) in a later phase; **not** history |
| — | Calendar (month view) | Partial | `Calendar` (`trainingCalendar/monthNew`) → `{Date, IsAllFinish, trainingPlanList}`; drops `otherActivities`, reservation flags, per-session `type`/`finishTime` present in fixture | No | Coach fact packs only | Corroborates history; type numbering differs from the history feed (§4.2) |
| — | Heart-rate graph | Implemented (live) | `HeartRate` tries detail routes for the session UUID, then `watchMsg/getHeartRateGraph`; returns avg/max/min/samples + downsampled series. Correctly treats `showHeartGraph=0` | No | Coach fact packs only | Good enough to reuse as-is behind an API |
| — | Live machine state / control (`/ws/browser`, `/ws/device`, `/tablet`) | Implemented, **irrelevant to history** | Versioned WS protocol (`ws/protocol.go:StatePayload` — connected/foreground/weight/running/clock-state only), Android AccessibilityService observation (`controller-android/.../machine/MachineState.kt`), diagnostic raw-tree capture files (`capture/WorkoutEvents.kt`: "No domain/workout state is stored here"). State is ephemeral by design | No (diagnostic captures only) | Owning browser/device only | **No.** Real-time machine control must not be confused with completed-record access; Recuerdos must never depend on it |
| — | AuthN/Z for a second programmatic consumer | Absent | Human cookie sessions (`store/auth.go`: Argon2id, 30 d sliding / 365 d cap) and a **shared** `GATEWAY_TOKEN` bearer for both WS roles (`ws/auth.go`, `cmd/server/main.go`). No scoped service credential, no API tokens, no OpenAPI document. `/api/ai/*` also enforces `ALLOWED_ORIGIN` on mutations | Sessions durable in GMVoice SQLite | Owner's browser only | A new narrow credential type is required (§7) — reusing a human session cookie or the gateway token for server-to-server sync is not acceptable |
| — | Speediance credential custody | Implemented (with a defect, §3.1) | Per-GMVoice-user file `<DataRoot>/users/<id>/credentials.json`, `0600`, atomic write (`core.go:saveCredentials`); login via `verifyIdentity`+`byPass`; **no auto-relogin** in Go (code 91 → `ErrAuthExpired`); EU host default with `SPEEDIANCE_HOST` override; `Versioncode 41000` pinned | Yes (files) | GMVoice process only | This is the asset Option A reuses and Option B would duplicate |

Two stale GMVoice documents deserve correction in GMVoice itself (noted,
not fixed here — GMVoice is read-only in this task):
`docs/SPEEDIANCE_AI_INTEGRATION_ASSESSMENT.md` claims "No per-rep data.
Speediance doesn't expose per-rep telemetry via the cloud API" — §4.4
disproves that against recorded payloads; and its client-type/relogin
description describes the retired Python, not the Go runtime.

### 3.1 GMVoice login-slot defect (must be verified before Option A relies on GMVoice auth)

Speediance keeps **one live session per client type** (the `App_type`
login header): `SOFTWARE` = the phone app, `HARDWARE` = Gym Monster,
and unused slots such as `BIKE`/`NANO` can be taken without displacing
either (reference project, `api_client.py: LOGIN_CLIENT_TYPES`, verified
live upstream; same model in GMVoice's retired Python client,
`CLIENT_TYPES` with default `bike`).

The current Go `SetCredentials` builds its login client with
`ClientType: "bike"`, but `HTTPClient.headers()` **always** sends
`App_type: SOFTWARE` and `Versioncode: 41000` — `ClientType` is stored
and echoed in `DisplacedError` but never transmitted. As written, a
GMVoice Go login therefore takes the **phone (`SOFTWARE`) slot** and can
sign out the official Speediance app session — precisely the failure the
Python design avoided by logging in as `BIKE` with `Versioncode "1"`.
Ordinary authenticated requests with `SOFTWARE` are fine (a token minted
on any slot works on `SOFTWARE` requests); only the two login calls
change identity.

Consequences for this design:

- Option A inherits GMVoice's credential lifecycle, so the login calls
  must be owner-verified (and very likely fixed to the bike-slot login)
  **before** Recuerdos sync depends on GMVoice re-logins. This task made
  no live call to test it; it is a code-reading finding (V2, §10).
- Option B must implement the bike-slot login from the start and must
  **never** auto-relogin on a phone-slot displacement (the reference
  client re-logins on code 90 only for `nano`/`bike` slots, for exactly
  this reason).
- The Go runtime's lack of auto-relogin is, for sync purposes, safer than
  the reference client's transparent relogin: an expired token surfaces
  as a visible sync failure instead of silently taking a session.

## 4. Speediance source-data availability and limitations

Cross-validated from three independent readings of the same unofficial
API: the reference project (live-verified upstream, `docs/API-NOTES.md`
+ changelog), GMVoice's recorded fixtures, and GMVoice's retired Python
parser. Treat every item as **unstable and unsupported**; nothing here
was re-verified live in this task.

### 4.1 History feed

- `GET /api/mobile/v2/report/userTrainingDataRecord?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD`
  returns the completed-session list for both projects (GMVoice
  `AthleteSnapshot`; reference `get_training_records
  get_training_history`). It is a **date-range query, not a paginated
  feed**: no page/cursor parameters are evidenced anywhere, and no
  per-session `updated_at` or revision field is evidenced in any
  consumer. *Do not invent cursor semantics* (§8 designs around this).
- Record fields evidenced across consumers: `trainingId` (stable
  external session ID), `title`, `type` (feed-specific numbering, §4.2),
  `startTime` (`"YYYY-MM-DD HH:MM:SS"` **local naive** — date and
  time-of-day, no offset), `trainingTime` (seconds), `totalCapacity`
  (reported session volume, account-unit load×reps aggregate),
  `calorie`, `belongUserHealth` (phone-health import flag — walks etc.,
  **not** gym sessions; every stats consumer excludes these from gym
  volume/streaks), and for cardio courses `courseType` (§4.5).
  Health imports may carry **no `trainingId`** (GMVoice's retired cache
  keyed them by a row fingerprint).
- Ordering, maximum range, and result caps of the feed are **unknown**
  (V3). Both known consumers ask for very wide ranges (GMVoice:
  2020-01-01→today every Coach turn; reference: windowed reconcile), so
  wide ranges evidently work, at unknown throttle cost (code 98/1004,
  §4.8).

### 4.2 Session types and detail routes

History-feed `type` → detail route (reference `session_detail.py`,
GMVoice retired `routes.py`, agreeing; GMVoice Go tries all four routes
in order and treats "wrong namespace" as a miss):

| History `type` | Kind | Detail route |
|---|---|---|
| 1, 6, 7 | Free Lift / quick | `freeTraining` (object shape, §4.3) |
| 2 | Course / program | `courseTrainingInfoDetail` |
| 3, 5 | Custom template | `cttTrainingInfoDetail` |
| 4, 9 | AI / Goal-Focused | `aiCourseTrainingInfoDetail` |
| 10 | Manual (off-machine app entry) | no exercises exist; summary-only record (`aiManualTrainingInfo/getById` carries title/sport/duration/calories/HR/distance) |

Traps: the **calendar feed numbers the same categories differently**
(GMVoice's retired `routes.py`, union map) — a `type` is only meaningful
with its source feed tagged. A session whose custom template was later
**deleted refuses detail permanently** ("Template has been deleted") —
the workout happened, its breakdown is gone (reference
`session_stats.py: PERMANENT_DETAIL_ERRORS`). Manual type-10 sessions
count as training days but contribute no volume and can set no records.

### 4.3 Detail payload shapes

- **List routes** (course/custom/AI): a list of exercises
  `{actionLibraryName, actionLibraryGroupId, trainingPartId2,
  completionMethod, isLeftRight, isUseDevice?, scores…, finishedReps[]}`
  where each set is `{finishedCount, targetCount, time, breakTime,
  leftRight, leftCount, rightCount, maxHeartRate, capacity, distance,
  pace, spm, trainingInfoDetail{…}}` (fixture-verified, §3).
- **`freeTraining` route**: one object `{actionList[].setList[].summary}`
  + session `totalCapacity`/`uuid`/`showHeartGraph`/… . Free Lift set
  **capacities** come back ×2.2-scaled on kg accounts (×1 on lb);
  `summary.weight` is already in the account display unit. The known
  reconciliation: compare Σ set capacities against the session total and
  pick the scale that matches (both projects implement it; a mismatch is
  surfaced as a warning, never silently "fixed").
- A `freeTrainingDetail` list-shaped variant exists for quick sessions
  whose `freeTraining` object has no `actionList` (reference client).

### 4.4 Sets, loads, telemetry, scores (strength detail)

- **`completionMethod` decides what the numbers mean** (reference
  API-NOTES §2, both parsers agree): `1` = rep target (`targetCount`/
  `finishedCount` are reps); `0` = duration window (`finishedCount`
  always 0); `2` = duration window (Row/Ski); `5` = **Vita level work**
  (`dataStatType: 6`): `targetCount` is **seconds**, `finishedCount` is
  reps achieved *inside* that window, intensity is a `level` CSV series
  (no ceiling — legitimate values exceed 10; `weights` is all zeros).
  `kindOf` in both GMVoice parsers maps 5/`dataStatType 6` → `level`,
  0/2 → `timed`, else `reps`.
- **Skipped sets**: `finishedCount=0` (reps) or `time=0` (timed/level).
  Reference finding: for reps-kind sets, `time` **equals `finishedCount`**
  (it is not a duration) — GMVoice Go stores it as `Seconds` for every
  kind, which mislabels reps-kind sets. Real per-rep durations come from
  the `*FinishedTimes` series. Consumers must interpret `time` per kind.
- **Load (resistance) is derived, not a plain field.** Canonical rule
  (both projects): a pinned side (1=left, 2=right) → that side's
  `leftWeights`/`rightWeights` max alone; both sides populated → the two
  maxima **sum** (dual-cable: each cable carries its share); else the
  single populated side; `weights` only as a single-cable fallback —
  on dual-cable movements `weights` is a *derived force-telemetry series*
  (values in neither side array) and reading its max invents a dropping
  load. Series are **ragged**: channels disagree on length within one
  set and must never be zipped by index (reference API-NOTES §5).
- **Per-rep telemetry exists** in `trainingInfoDetail`:
  `left/rightWatts` (power), `left/rightRopeSpeeds` (m/s),
  `left/rightAmplitudes` (ROM, m),
  `left/rightFinishedTimes` (per-rep durations), `left/rightBreakTimes`,
  `left/rightWeights`, `left/rightTimestamps`, `leftMaxRopeLengths`;
  `left/rightMinRopeLengths` are high-frequency position samples, **not**
  per-rep. One GMVoice fixture set carries all of these (§2).
- **Device scores & PR flags** ride on the exercise object:
  `forceControlScore`, `amplitudeStableScore`,
  `bilateralBalanceScore`, `completionScore`, `actionRating`, plus
  `maxWeight`, `totalCapacity`, and PR flags `maxWeightPr`,
  `oneRepMaxPr`, `totalCapacityPr` (reference fixture-verified).
- **`maxHeartRate` per set**: `0` means "no watch", i.e. **missing, not
  zero** (both parsers encode exactly this).

### 4.5 Cardio / rowing

- Cardio sessions are identified in records by `courseType: 2` (the one
  clean separator; `totalCapacity==0` also matches skipped strength
  sessions — reference `cardio_stats.py`). Their numbers live in a
  **session-info summary**, not sets: `trainingTime`, `totalDistance`
  (m), `calorie`, `totalEnergy`, `completionRate`, machine-side `rpe`.
  Deterministic derivations (pace/500 m, speed, cal/min, energy kJ,
  avg watts) are pure arithmetic over those fields and are uncontroversial
  — but they are **derived**, and must be labelled as such (§5).
- Rowing/ski per-point telemetry: `GET /api/app/boatingSkiDataGraph/{uuid}`
  keyed by session **UUID, not trainingId** (the numeric id answers
  null). `pointDataList` samples carry `time, spm, pace, power,
  resistance` and the programmed target band (`minSpm/maxSpm/
  minResistance/maxResistance`); blocks are cut at band changes (GMVoice
  retired `rowing_telemetry`; reference `rowing_stats.py`). Only call it
  when the session advertises `existBoatingSkiDataGraph`.

### 4.6 Exercise catalogue

- Library endpoints (reference `get_categories`/`get_library`): category
  tabs (`actionLibraryTab/list?deviceType=`) → per-tab groups
  (`actionLibraryGroup/trainingPartGroup?tabId=&deviceTypeList=`) →
  batch details (50 ids/call). Each library entry carries the stable
  group `id`, name, `trainingPartId2` body part (11 Chest, 12 Shoulders,
  13 Back, 14 Glutes, 15 Legs, 16 Core… — 16 Arms, 17 Core, 18 Full
  body), `mainMuscleGroupList`/`auxiliaryMuscleGroupList`
  (`muscleGroupName`s), `isUseDevice`, device-type lists, and
  recommendations (`recommendedWeight` — **in kg even on lb accounts**,
  the one converting field — and `recommendedLevel`, no min/max).
  GMVoice's retired Python had an equivalent catalogue module; the Go
  runtime has none (§3.7).
- Muscle attribution (both retired/reference implementations agree):
  main muscles take the exercise's full derived volume, assisting
  muscles **half** — attributed totals therefore exceed lifted volume by
  design; it is a *share of attention*, not a decomposition of load.
  Timed/level (unweighted) work is counted separately, never as zero
  volume. Any UI must state this (§9).
- **Version gating bites the catalogue silently**: at `Versioncode
  40399` the library returned 885 exercises; at 40400 (Vita) 892; at
  41000, 1042 — newer entries are *omitted without error* below their
  gate, while detail requests for gated content fail loudly with code 98
  (§4.8). Catalogue absence therefore never proves deletion.

### 4.7 Units

- Account weights are stored/returned **verbatim in the account's unit**
  (`unit: 0`=kg, `1`=lb in the reference config; GMVoice login maps
  `unit:1`→`"lb"`, else `"kg"`). No conversion happens on read or write
  in either project — the reference documents a real incident where a
  hard-coded kg prompt silently prescribed ~45% loads on a lb account.
- GMVoice Go assumes kg in comments (`Set.Weight` "always kg", loader
  defaults missing unit to kg) while carrying a `Unit` field it never
  applies to session detail. **The owner's GM2 account unit is unknown
  to this discovery (V1)** and decides whether Go-parsed loads are kg or
  mislabelled lb. Recuerdos must store the account unit as provenance
  and canonicalize once, at ingestion, with the original retained
  (DATA_GOVERNANCE §3 pattern).
- `totalCapacity`/volume inherits the account unit (load×reps). Session
  `calorie`, cardio `totalDistance` (m) and `totalEnergy` units are
  evidenced by consumer derivations but not independently confirmed
  (V10).

### 4.8 Versioning, throttling, sessions, regions

- `Versioncode`: both projects pin **41000**. GMVoice measured live that
  41100 is rejected by some backends (code 1004 "Invalid nonce string")
  while 41000 works everywhere; the reference warns that implausibly
  high codes (≥42000) or rapid oscillation trigger anti-abuse throttles.
  Code 98 at 41000 is a **throttle**, not a version gate — never bump the
  version to chase it. Permission to ever change this value is an
  upstream-reverification event, not a code tweak.
- Body `code` is authoritative (HTTP 200 carries rejections): 90 =
  displaced (same-slot login elsewhere), 91 = token expired, 98/1004 =
  throttle ("Please upgrade…" / invalid nonce), other non-zero =
  rejected. A throttled **write** may already have landed (both projects
  carry a `MayHaveWritten` honesty flag) — reads for Recuerdos sync are
  GETs, so the risk here is wasted calls, not phantom writes.
- Sessions: one per `App_type` slot (§3.1). The reference client
  auto-relogins from saved credentials on 91 — and on 90 **only** when
  its slot is a free one (`nano`/`bike`); GMVoice Go never auto-relogins.
  For a background sync, visible failure beats silent slot-taking.
- Regions: EU `euapi.speediance.com` vs Global `api2.speediance.com`
  (reference picks by configured region; GMVoice defaults EU and allows
  `SPEEDIANCE_HOST` override, but `SetCredentials` hard-codes region EU).
  The owner's region is V1.

### 4.9 Export/manual import reality check (Option D evidence)

No vendor history export (CSV/JSON/account download) is evidenced in
either codebase or the reference docs. The reference app's JSON
import/export is for **workout templates** (prescriptions), not completed
history, and its history is still fetched from the same feed. Treating
Option D as available would require evidence this discovery did not find;
it remains a manual-entry fallback only (§5.4).

### 4.10 What the reference project teaches about sync (adopt the shape, not the code)

- **Derived-cache discipline** (`session_stats_store.py`): per-session
  exercise stats are a *recomputable* cache stamped with
  `DERIVED_VERSION`; bump the version and stale derivations are ignored
  and re-derived. Scanned-but-unreadable sessions are marked so they are
  never refetched forever.
- **Bounded reconcile** (`session_stats.py`): oldest-first fetch budget
  per run (40), resumable; deletions honoured **only inside the window
  actually listed**; permanent errors ("template has been deleted")
  settled once, transient errors retried.
- **Freshness split**: dashboard loads top up the last 10 days (≤5
  sessions); a weekly cron does full reconciliation. (§8 combines both.)
- **Deterministic vs interpretation split**: `progression.py` emits
  facts (top load vs previous, completion, ROM change, power/speed
  trends peak→last, rep slowdown vs fastest rep) with an explicit
  "no verdicts" contract; `coach.py` then interprets, cites the numbers
  it was given, and treats the athlete's **felt rating** as outranking
  every sensor metric. Recuerdos' AI design (§11) adopts exactly this
  boundary. Note one reference inconsistency to avoid importing: the
  Coach path's `_set_facts` reads load as `weights[0]`, while its
  dashboard/muscle path uses the side-array rule — proof that load
  derivation must exist **once**, versioned, in Recuerdos (§5).

## 5. Data-source options compared

Scoring: ● strong · ◐ workable with caveats · ○ weak. "New code" is
total system code to reach v1 (both repos for A).

| Criterion | A. GMVoice read-only history API | B. Independent connector in Recuerdos | C. Separate acquisition component | D. Manual/export import |
|---|---|---|---|---|
| Data completeness | ◐ Needs parser widening + catalogue/cardio additions in GMVoice (§3 gaps are real but bounded) | ◐ Same parser work, done in Recuerdos instead | ◐ Same work, third codebase | ○ No verified export (§4.9); manual entry cannot reproduce telemetry |
| Gym Monster 2 compatibility | ● GMVoice already talks to the owner's account (`deviceType`, EU host, 41000) | ◐ Must re-derive region/deviceType/unit handling | ◐ Same | ○ n/a |
| Reliability / API fragility | ● One upstream client, one throttle surface; GMVoice mediates pacing | ○ Two clients (GMVoice Coach + Recuerdos sync) hit the same throttled API | ◐ Single client, but new moving part | ● No upstream dependency — its only virtue |
| Auth/session interference | ◐ Inherits GMVoice's login; **blocked until the §3.1 slot defect is verified/fixed** | ○ Recuerdos must store Speediance credentials passwords/tokens and own the bike-slot login discipline forever | ○ Third credential custodian | ● None |
| Amount of new code | ◐ Smallest: revive cache (§3.9) + windowed reads + widened DTOs in GMVoice; sync+normalize in Recuerdos | ○ Full Speediance client (signing headers, login, throttle taxonomy, parsers) duplicated | ○ Client + service + contract + ops | ● Smallest code, largest user labour |
| Deployment/operational complexity | ● No new deployable; two existing binaries | ● No new deployable | ○ New service, storage, scheduling, monitoring | ● None |
| Independent deployability | ● Recuerdos works with GMVoice down (cached copy); GMVoice unaffected except additive reads | ● Fully independent both ways | ● Independent, at ops cost | ● Independent |
| Security / credential handling | ● Credentials stay in exactly one place (GMVoice, per-user 0600 files); Recuerdos holds only a scoped GMVoice service token (§7) | ○ Speediance password/token custody duplicated into Recuerdos server secrets | ○ Same, plus another secret store | ● No credentials; but manual data has no provenance strength |
| Ease of testing | ● GMVoice fixtures + reference-shaped fixtures replay parser changes; Recuerdos tests against a stub contract server | ◐ Same fixtures, but two parsers to keep honest | ○ Contract + service + consumer tests | ● Trivially testable, tests little |
| Long-term maintenance | ◐ Upstream-breakage fixes land once (GMVoice), Recuerdos sees a versioned contract | ○ Every upstream quirk fixed twice | ○ Worst: quirk fixes + a third deployment to babysit | ◐ Stable because it does nothing |

### 5.1 Why A, and its conditions

A is preferred **because credential/session custody is the scarce,
risky resource** in this system (§3.1, §4.8), and GMVoice already holds
it per user, already proved the cache/sync design in Python, and already
consumes history+detail+HR live for its Coach. The A-change in GMVoice
is: (i) fix/verify the bike-slot login, (ii) revive the training cache
(writers/readers for the already-migrated tables, tail-window sync),
(iii) widen typed DTOs to carry what its own retired parser and fixtures
already carry (target/level/rest/HR/scores/groupId, cardio summary,
catalogue snapshot), (iv) expose narrow dated reads behind a scoped
service credential. None of that touches GMVoice's gateway, Android
path, WS protocol, or Coach behaviour.

Conditions (all must hold; otherwise fall back to B):

1. Owner (GMVoice maintainer = same household) approves the GMVoice
   change as its own small milestone — Recuerdos must not grow a
   dependency on an uncommitted GMVoice behaviour.
2. V2 (§10) confirms GMVoice re-login does not displace the phone app.
3. The GMVoice API is **additive and versioned**; Recuerdos fails closed
   on unknown versions (INTEGRATIONS §5).

### 5.2 Option B (fallback, fully designed)

If A is refused, Recuerdos server implements the connector directly:
bike-slot login (`App_type: BIKE`, `Versioncode "1"` on the two login
calls only, `41000` thereafter), EU/Global host by config, no
auto-relogin on displacement, credentials in Recuerdos server-side
secret storage (0600-equivalent), and then **exactly the §8 sync
contract** against the feed. The normalization/domain design (§6) does
not change — only the transport does. This is deliberate: the expensive
decision (own the normalized copy, assume a weak upstream) is already
made either way.

### 5.3 Option C — rejected now

A separate acquisition process would be justified by multi-tenant scale,
independent scaling, or a hostile-network boundary. None exists: one
household, one Gym Monster, one Speediance account in practice, LAN
deployment. It would add a deployment, a storage lifecycle, and a third
credential custodian to protect nothing. Revisit only if a second
account/household ever appears.

### 5.4 Option D — manual fallback only

Keep as (a) the user-feedback journal (§6, native to Recuerdos, not an
import), and (b) hand-entered off-machine sessions if ever wanted
(manual type-10 shape). Do not build a history importer around an
unverified export format; if Speediance ever ships a real export, it
enters through the same normalization + provenance rules
(DATA_GOVERNANCE §7) as a later, evidence-based addition.

## 6. Recommended data flow and synchronization contract

### 6.1 Data flow (Option A; B substitutes the first hop)

```text
Speediance cloud (unofficial API, unstable — §4)
  │  GMVoice owns credentials, pacing, cache (revived §3.9 design)
  ▼
GMVoice ── narrow versioned read-only history API (PROPOSED, §6.2)
  │  scoped service credential, per mapped user, date-windowed
  ▼
Recuerdos server sync job ── normalize once, store own copy (§6.3 domain)
  │  idempotent upsert, tombstones, derivation versions
  ▼
Recuerdos API (owner-scoped) ── TanStack persisted collections (bounded)
  │
  ▼
Training UI (§9) · future AI tools (§11) — never the upstream directly
```

Rules that hold in both options: Recuerdos never reads GMVoice's
database/files or Speediance directly through the browser; previously
imported sessions remain fully usable when the source is down; sync is
server-side, periodic + manual-refresh-triggered, concurrency-1 per
user, and never blocks manual feedback entry.

### 6.2 Proposed GMVoice→Recuerdos contract (smallest sufficient)

Endpoint *names* are deliberately not fixed here (INTEGRATIONS: inventing
names would fabricate a contract); the **shapes and obligations** are:

| Operation | Obligation |
|---|---|
| List sessions in `[from,to]` dates for the mapped user | Returns feed rows **verbatim-shaped** (trainingId nullable-proof, title, feed-tagged raw `type`, `startTime` full local timestamp, `trainingTime`, `totalCapacity`, `calorie`, `belongUserHealth`, `courseType`) + `contractVersion` + `coveredWindow` (echo of the range actually listed — the tombstone authority, §6.3). No pagination invented: the window **is** the bound; Recuerdos chunks by month/year |
| Get one session's detail by trainingId (+ feed type) | Returns the widened typed detail: exercises (groupId, body-part, kind, scores, PR flags, reported `totalCapacity`/`maxWeight`), sets (target/done, level, rest, side, counts, per-set maxHR, distance/pace/spm, capacity), optional series (§6.3 telemetry), cardio summary when applicable, HR summary/series when available, `deriveWarnings[]` (e.g. Free-Lift scale mismatch), and an `unreadable` disposition for deleted-template sessions. Typed `unavailable` ≠ empty |
| Catalogue snapshot | Full library entries (§4.6) + `fetchedAt` + `versionCodeUsed` (absence is not deletion proof) |
| Sync status | Per-user `lastAttemptAt/lastSuccessAt/lastError(generic)/coveredWindows` so Recuerdos can show honest freshness without polling the feed |

Auth: a dedicated, revocable, per-installation service credential
(server-side secret in Recuerdos config; GMVoice stores only its hash),
authorized for exactly one mapped GMVoice user (or exactly the mapped
set, if the household later maps both members), read-only, versioned
(`v1`), constant-time compared, never logged. Human cookies and the WS
gateway token are **not** reused (§3).

### 6.3 Sync algorithm (Recuerdos side; GMVoice cache mirrors it)

Upstream realities honored: date-range feed, no cursor, no `updated_at`,
details fetch-once-immutable (completed machine sessions are written at
workout end — the retired GMVoice cache's assumption), app deletions and
deleted-template detail loss exist.

1. **Initial backfill.** Chunk `[earliest, today]` into bounded windows
   (default: calendar months; a window is retried whole on transient
   failure). For each listed gym session (exclude `belongUserHealth`
   imports from the Training domain — §6.4), upsert the session row,
   then fetch+store detail oldest-first under a per-run budget
   (reference: 40/run). Progress is the stored covered-window set;
   resume = continue with uncovered windows. Interrupted backfill loses
   nothing (upsert keyed by external ID).
2. **Tail sync (steady state).** Fetch
   `[newestImportedDay − 7d .. today]` in one window (the 7-day overlap
   absorbs late-arriving sessions and clock/date edge cases; both prior
   implementations chose 7 days), upsert, fetch details only for ids
   never successfully detailed (or `unreadable`-settled, or stored under
   an older `derivationVersion`). Manual "Refresh" runs the same tail
   immediately. ≥60 s between automatic tail fetches per user (retired
   GMVoice `SYNC_MIN_INTERVAL` precedent) to avoid throttle bait.
3. **Idempotent imports.** Upsert key `(external_system, external_id)`;
   replays are field-identical no-ops. Session/exercise/set rows are
   replaced atomically per session (a half-written session never
   appears). Derivation-affecting parser changes bump `derivationVersion`
   and re-derive from stored raw detail payloads (store the raw detail
   JSON alongside normalized rows — §6.4 — so re-derivation needs no
   refetch and no upstream call).
4. **Partial batches.** Per-session atomicity; the batch report counts
   `listed/added/updated/unreadable/failed(transient)/failed(permanent)`
   plus covered windows. Transient failures (408/429/5xx/timeout/code
   98/1004) retry with bounded exponential backoff; auth failures
   (91/displaced) park the sync in a visible failed state with a generic
   message — **never** silent re-login attempts from Recuerdos.
5. **Deletions/tombstones.** A locally-known gym session inside a
   **fully listed** window that the source no longer lists becomes a
   tombstone (`deleted_at`, provenance `source_deleted`) — excluded from
   stats/PRs, retained for audit, never hard-deleted by sync. Absence
   outside a covered window proves nothing and deletes nothing
   (reference `stale_ids` discipline). Local manual delete of an
   integration-owned session (U-22): proposed = allowed only as a local
   tombstone override with provenance, resurrected only by an explicit
   re-import — never by sync silently un-deleting; owner confirms.
6. **Unreadable details.** "Template has been deleted" ⇒ mark settled
   `unreadable` with reason; the session row (from the feed) still counts
   as trained, contributes no exercises/volume/PRs, and is never
   refetched (unless derivation version changes *and* a refetch policy
   says otherwise). Distinguish in UI: *detail unavailable (template
   deleted)* ≠ *empty workout* ≠ *not yet synced*.
7. **Versioning.** Contract `v1` pinned by Recuerdos adapter; unknown
   major ⇒ fail closed, ingest nothing, surface status. Payload carries
   `derivationVersion` per session; catalogue carries `versionCodeUsed`.
8. **Freshness.** Every sync attempt (success or failure) updates
   per-user sync state; UI shows last-synced time and covered range.
   Stale data is labelled stale, never presented as current.

### 6.4 Scope exclusions at ingestion

- **Phone-health imports** (`belongUserHealth`): excluded from Training
  v1 (they are activity, not gym sessions — every consumer agrees).
  If ever wanted, they land as a separate activity kind with a
  fingerprint identity, not as workout sessions. *(U-33)*
- **Manual type-10 sessions**: valid training days, no exercises.
  Ingest as sessions with `detailKind=manual` and no exercise rows. *(U-33)*
- **Off-machine log sets** (GMVoice's own `OffMachineSet` store): not
  Speediance data; out of scope unless a future manual-entry feature
  designs its own provenance. Never silently merged into machine stats.

## 7. Proposed conceptual domain model

No migrations or structs yet — this is the contract a migration must
satisfy. Generalized rules from DOMAIN_MODEL §1 apply (UUIDs,
`(household_id, user_id)` scoping, `revision`, soft tombstones,
provenance), with training-specific semantics below. **Four kinds of
value are kept rigorously separate:** (a) *reported* (verbatim upstream),
(b) *parser-derived* (e.g. set load from side arrays — carries its rule
+ version), (c) *calculated* (stats/PRs — recomputable, never stored as
if observed), (d) *user-entered* (feedback) and (e) future *model
interpretation* (never stored as measurement). Missing data is a
first-class state: `missing` (field absent) ≠ `unsupported` (kind has no
such concept) ≠ `not_applicable` ≠ `0` (a real zero, e.g. skipped set)
≠ `unreadable` (detail refused). `maxHeartRate: 0` is missing-by-vendor-
convention and normalizes to missing.

### 7.1 Entities

**WorkoutSession** — one completed training record.
`id` (UUID, local) · `household_id` (integrity) · `user_id` (**owner**;
the athlete) · `external_system='speediance'`, `external_id=trainingId`
(nullable only for fingerprint-keyed health imports — excluded in v1) ·
provenance `via='gmvoice'|'direct'`, `source_ref`, `first_seen_at`,
`last_seen_at`, `imported_at` · `external_updated_at` (**NULL —
unsupported upstream; presence of the column documents the absence, it
must never be fabricated from sync time**) · `title` · `started_at`: the
reported local timestamp string **verbatim** + `started_timezone`
(the mapping-timezone assumption recorded as provenance, §7.2) +
derived `started_at_utc` (nullable when timezone unknown) ·
`ended_at_utc` = derived start+duration, flagged derived · `duration_sec`
(reported `trainingTime`) · `calorie_reported` (raw value; unit presumed
kcal, **unverified — V10**) · `volume_reported` (raw `totalCapacity`,
account-unit) · `account_unit` (`kg|lb`, from credentials provenance) ·
`session_type_raw` + `type_feed` (`history|calendar`) · `detail_kind`
(`free|course|custom|ai|manual|unknown`, derived by the §4.2 map) ·
`is_gym_session` (false for health imports — excluded in v1) ·
`detail_disposition` (`pending|stored|unreadable|manual|failed`) ·
`derivation_version` · `raw_detail` (verbatim payload JSON, re-derivation
source) · `deleted_at` tombstone · audit/`revision`.
*Mutability:* externally mutable only via tombstone/re-import; feedback
fields live on separate rows so sync can never overwrite user words.

**WorkoutExercise** — one exercise occurrence in a session (machine may
repeat a movement in blocks; occurrences are **not** merged at storage —
merging is a derived view, cf. reference `reduce_exercises`).
`id` · `session_id` · `position` · `catalogue_group_id` (external
`actionLibraryGroupId`, nullable) · `name_reported` (verbatim, incl. the
"not picked in app" fallback flagged as such) · `kind`
(`reps|timed|level|unknown`, from `completionMethod`/`dataStatType`) ·
`body_part_id_reported` (`trainingPartId2` raw) · scores nullable each:
`force_control_score`, `amplitude_stable_score`,
`bilateral_balance_score`, `completion_score`, `action_rating` ·
PR flags reported: `max_weight_pr`, `one_rep_max_pr`,
`total_capacity_pr` (booleans **as reported by the machine** — distinct
from Recuerdos-calculated records, §9) · `reported_max_weight`,
`reported_total_capacity` (verbatim when present) · `uses_device`
(nullable; absent ⇒ assume true per reference reasoning) ·
`catalogue_entry_id` (nullable FK, resolved at read/derive time).

**WorkoutSet** — one set occurrence.
`id` · `exercise_id` · `position` (worked order; skipped sets retain
their original position — never renumbered away) ·
`target_reps` (reps-kind only; NULL otherwise) · `target_seconds`
(timed/level windows; NULL for reps-kind) · `done_reps` ·
`time_reported_raw` (verbatim `time`, meaning is kind-dependent — §4.4) ·
`level` (Vita only, unbounded int) · `load_reported` (verbatim when the
payload carries one: Free-Lift `summary.weight`, template values) ·
`load_derived` + `load_rule` (`side_max_sum|side_max_single|
weights_fallback|not_applicable|missing`) + `derivation_version` ·
canonical load storage: **integer milli-units** of the canonical unit
after one-time conversion at ingestion (original account-unit value +
unit retained alongside, DATA_GOVERNANCE §2 pattern; exact milli-vs-
decimal choice is U-31) · `side` (0 none, 1 left, 2 right) ·
`left_reps`/`right_reps` (nullable) · `rest_sec` (`breakTime`) ·
`max_heart_rate` (NULL when vendor 0) · `distance_m`/`pace`/`spm`
(nullable, cardio-kind sets) · `capacity_reported` (nullable; Free-Lift
scale warning preserved) · `skipped` (derived flag per kind rule,
versioned) · `complete` (**derived**: done ≥ target for reps-kind;
never stored as reported).
*Mutability:* immutable once imported under a derivation version;
re-derivation replaces derived fields only, reported fields never change.

**WorkoutSetTelemetry** *(optional; recommend deferring storage to v1.1)* —
per-set series, one row per (set, channel, side):
`channel` (`watts|rope_speed|amplitude|finished_time|break_time|
weight|timestamp|max_rope_length`), `values[]` **independent arrays**
(ragged by design — never zipped into per-rep rows), `value_count`.
Storage cost is real (dozens of floats × channels × sets); v1 can fetch
detail on demand for display without persisting series, then persist
when a charting milestone justifies it. *(U-32)*

**CardioSummary** *(nullable 1:1 on session)* — reported:
`distance_m`, `calorie`, `total_energy` (raw + unit provenance),
`completion_rate`, machine `rpe_reported` (⚠️ vendor field — **not** the
user's felt rating, §7.1 feedback). Derived (labelled, versioned):
`pace500`, `speed`, `cal_per_min`, `energy_kj`, `avg_watts`.
Rowing per-point blocks (`boatingSkiDataGraph`) follow the telemetry
deferral above.

**HeartRateSummary** *(nullable 1:1)* — reported-derived by the vendor
graph read: `avg/min/max`, `samples`, downsampled `series[]`
(`downsampled_from_count` retained; the series is a display reduction,
not raw samples).

**ExerciseCatalogueEntry** — snapshot rows, refreshed wholesale:
`external_group_id` (unique per system) · `name` · `body_part_id` ·
`main_muscles[]`, `assist_muscles[]` (names verbatim) ·
`uses_device` · `recommended_load_reported` (**kg**, per §4.7) ·
`recommended_level` · `device_types[]` · `snapshot_fetched_at`,
`snapshot_version_code`. Absence from a snapshot ≠ deletion (§4.6);
entries are superseded, exercises already imported keep their reported
name/groupId regardless.

**UserFeedback** — the only user-authored training data.
`id` · `session_id` (owner = session owner) · `user_id` ·
`effort` (optional ordinal felt-difficulty, e.g. five-step
easy→maximal; exact labels are a UX decision) · `notes` (optional free
text) · per-exercise rows `UserExerciseFeedback {exercise_id, effort?,
notes?}` (optional, sparse) · `revision`, timestamps, tombstone.
*Rules:* never required, never blocking, never overwritten by sync,
excluded from nothing (it is ground truth about *feeling*, per the
reference Coach's central lesson), included in exports/AI context only
for the owner.

**SyncState** — per `(user_id, external_system)`: `covered_windows[]`,
`last_attempt_at`, `last_success_at`, `last_error` (generic class only),
`contract_version`, counts. Drives freshness UI and resume.

### 7.2 Time and timezone semantics

Upstream `startTime` is a naive local timestamp. Recuerdos stores it
verbatim, records the timezone assumption used to derive UTC (the mapped
user's timezone at import time — household timezone per U-8 reasoning,
stored per record), and derives `started_at_utc` only under that recorded
assumption. Day attribution for streaks/weekly buckets uses the
**recorded** timezone, stated in UI where relevant. Durations are integer
seconds. End instants are derived (start+duration) and labelled derived.

## 8. Identity, privacy, and ownership rules

1. **Training data is private to one Recuerdos user by default.**
   `user_id` is the owner; there is no "shared workout" in v1 and no
   household visibility into another member's sessions, exercises, sets,
   feedback, or catalogue-derived stats. This extends SECURITY §9's
   existing "Workouts / health: own only" row — it is not a new exception.
2. **Explicit mapping, never inference.** A link table concept
   `(recuerdos_user_id ↔ gmvoice_user_id/external_ref)` is created by an
   explicit, ownerConfirmed server-side act (household owner configuring
   the integration for a member, audited like membership changes). Email,
   display name, login_name, or Speediance email similarity **must never**
   auto-map (INTEGRATIONS §2, U-21 refined). Unmapped external users'
   records are not imported (quarantine is unnecessary if import is
   keyed by the mapped user from the start). Unmapping stops future sync;
   already-imported rows stay with their Recuerdos owner (no silent
   re-attribution; a mapping *change* requires explicit re-attribution
   with audit, or export+reimport).
3. **Two household members, asymmetric data.** The second member has no
   Speediance account mapped unless the owner deliberately maps one;
   their Training section is honestly empty ("not connected"), never
   filled with the other member's data and never showing placeholders
   that reveal the other's training existence (DESIGN §4 absence rule).
   Existence hiding applies: another user's session IDs 404 identically
   to missing IDs (SECURITY §3).
4. **Every path authorized.** List/detail/search/aggregates/exports/
   future AI tools scope by `user_id = principal` in SQL (no
   load-and-redact). Sync credentials can only ever fetch the mapped
   user's data; the GMVoice service credential is bound to that mapping
   server-side, so a misconfigured mapping cannot widen to "all users".
5. **Revocation.** Membership revocation kills sessions immediately
   (existing M6 behaviour); the revoked user's training records become
   API-inaccessible like their private finance records (U-4 end-state).
   Sync for a revoked/unmapped user stops; queued feedback mutations
   from a revoked principal are rejected, never replayed (ADR 0011).
6. **Release blocker.** Two-principal tests (owner vs other member:
   list/detail/aggregate/search/export-differential, hidden≡missing)
   must pass before any Training endpoint is enabled — the same bar as
   the finance transfer-privacy test (AGENTS.md §8).

## 9. Training UI v1 scope (data-gated)

Design only what verified data supports. Mantine-first (DESIGN §1–2);
new TanStack collections with stable IDs for the bounded working set
(recent sessions + their exercises/sets; older history online), following
ADR 0011 patterns. Feedback writes may reuse the outbox in the
implementing milestone; **read-mostly is the v1 posture** — imported
history is never edited in the browser.

**Overview (v1):**

- Recent sessions (title, date, duration, exercises count).
- Training consistency: trained-days, streak (today-without-session does
  not break a streak — reference rule), sessions/week. Health imports
  and manual type-10 handling per §6.4, stated in the streak definition.
- Weekly volume **only** where valid: reps-kind sets with a known
  load interpretation, in the canonical unit, labelled with the load
  rule + derivation version. Timed/level work shown as its own series,
  never folded into volume as zero.
- Session duration and reported calories when present (unit provenance
  per V10).
- Personal records **as Recuerdos-calculated**, with exact definitions
  (§9 Progression), plus the machine's reported PR flags shown
  separately and labelled "device-reported".
- Muscle-group distribution **only with catalogue sync**, always with
  the attribution explainer (main=full, assist=½, totals are attention
  shares; unweighted exercises counted separately; unknown-catalogue
  exercises listed). Without catalogue coverage the panel says
  "unavailable — catalogue incomplete", never a partial distribution
  dressed as complete.

**History (v1):** chronological sessions; filter by date range and
exercise (name/groupId); session detail drill-down (exercises → sets
with target vs done, load+unit+rule, rest, level, side, maxHR,
skipped markers); cardio summary when present; HR summary when
available. Every numeric cell distinguishes **missing / unsupported /
zero / unreadable** (§7) — no invented zeros, no grey "—" ambiguity
without a legend.

**Progression (v1):** per-exercise top-load trend and best-day-volume
trend (definitions: *top load* = max derived/reported load among worked
reps-kind sets; *best day volume* = Σ reps×load over the day's sessions;
timed/level exercises progress by seconds/level/done-reps instead);
weekly counts; personal-best list with date, value, previous best, and
provenance (which session set it). Per-rep telemetry charts deferred
to v1.1 with telemetry storage (U-32).

**Journal (v1):** optional session effort + optional notes, optional
per-exercise effort; editable by owner only; "no rating" is a normal
state, never a nagged empty form. Machine `rpe` (§7.1) is shown, if at
all, as "device-recorded", never merged with felt effort.

**Explicitly deferred:** workout builder/generator, program scheduling,
voice control, live device control from Recuerdos, social/sharing
features, generic third-party fitness-platform framework, AI coaching
(§11), per-rep charting, phone-health activities, off-machine logging.

## 10. Verification required on the real Gym Monster 2 account (before implementation)

No live call was made in this discovery. Each item blocks the named
design decision; all are owner-account checks to run under supervision,
using the bike-slot login discipline (§3.1) — never by displacing the
phone app experimentally.

| ID | Verify | Blocks |
|---|---|---|
| V1 | Account **unit** (kg vs lb) and **region** host (EU vs Global); `deviceType` for GM2 | Load canonicalization, GMVoice region hard-coding (§4.7) |
| V2 | A GMVoice Go (re)login does **not** sign out the official app; if it does, confirm the bike-slot fix (`App_type: BIKE`, Versioncode `1` on login calls) restores that | Option A entirely (§3.1) |
| V3 | History feed: ordering, wide-range behaviour, caps, `startTime` format/timezone on this account, `type` numbering as-seen, `belongUserHealth` presence, trainingId-null cases | Sync windows, session identity, §6.4 exclusions |
| V4 | One detail payload per kind on this account (custom/free/course/AI/manual/cardio): field presence (scores, PR flags, target/level/rest/HR, series channels + raggedness), `freeTrainingDetail` variant occurrence | Parser/DTO widening scope (§3.3–3.6) |
| V5 | Free-Lift capacity scale on this account (kg ⇒ ×2.2 reconciliation?) | Load derivation rule |
| V6 | Dual-cable load semantics for the owner's barbell/unilateral movements (side arrays vs `weights`) | `load_rule`, volume validity |
| V7 | Deleted-template detail error text + permanence; app-deleted session absence in a re-listed window | Unreadable/tombstone dispositions |
| V8 | Catalogue at Versioncode 41000 for GM2's deviceType: counts, missing-entry behaviour, muscle lists completeness for the owner's exercises | Muscle distribution readiness |
| V9 | Throttle behaviour (98/1004) under a realistic backfill burst; safe fetch budget/interval | Backfill budget (§6.3) |
| V10 | Units: `calorie`, `totalDistance`, `totalEnergy`, `pace`, `spm` as-returned | Cardio/duration displays |
| V11 | Owner accepts the scoped service-credential shape (§6.2) and GMVoice change scope (§5.1) | Option A contract |
| V12 | Rowing/ski availability (`existBoatingSkiDataGraph`, UUID-keyed graph) for any cardio the owner actually does | CardioSummary scope |

## 11. Future AI readiness (no AI built here)

Per AI_ARCHITECTURE (proposed): models interpret server-computed facts;
they never compose SQL and never compute training metrics from raw rows.
The Training domain must therefore grow **deterministic, owner-scoped
tools** beside the API. Required tool set (names illustrative):

| Tool | Inputs | Bounded output | AuthZ | Deterministic? | Provenance |
|---|---|---|---|---|---|
| `list_workouts` | date range, detail_kind?, limit | session summaries (id, date, title, duration) ≤ limit | requester = owner only | Yes | tool name + session IDs + sync snapshot time |
| `get_workout` | session ID | exercises+sets (reported fields; derived loads carry rule+version) | owner only; hidden≡missing | Yes (assembly) | session/exercise/set IDs, derivationVersion |
| `exercise_progression` | catalogue groupId or name, range | time-ordered top-load / best-day-volume / timed-series per kind | owner only | Yes | groupId, unit, definitions |
| `weekly_summary` | week (in recorded tz) | sessions, trained days, valid-volume (with inclusions), duration/calorie totals-as-reported | owner only | Yes | week def, tz, sync time |
| `muscle_distribution` | range | by-muscle/by-body-part attribution + ratios, `unweighted` + `unknown` counts | owner only | Yes (attribution v1 rules stated) | attributionVersion, catalogue snapshot time |
| `compare_periods` | two ranges | deltas of the above metrics | owner only | Yes | both ranges + defs |
| `personal_records` | range | records with value/previous/date | owner only | Yes | session IDs per record |
| `get_feedback` | session ID(s) | felt effort/notes | owner only | Yes | feedback revision |

Un-citable questions (must be refused or heavily hedged in-product):
injury prediction, medical diagnosis, precise recovery/readiness
scoring, true energy expenditure, exact 1RM (an Epley estimate may be
offered **labelled as an estimate**, never as a measurement), form
quality beyond device scores, causation ("why did I plateau"), and
anything about exercises the version-gated catalogue never returned.
Consent/egress rules stay per AI_ARCHITECTURE §4 (default no egress;
GMVoice's own Coach is a separate system with its own consent story —
Recuerdos must not piggyback on it).

## 12. Risks, unknowns, decisions, and non-goals

**Headline risks.** (1) *Session displacement*: a wrong-slot login signs
the owner out of the official app — mitigated by §3.1 discipline, V2
verification, and no auto-relogin. (2) *Silent data loss by misread*:
load/unit/kind misinterpretation (§4.4, §4.7) corrupts every derived
statistic while looking plausible — mitigated by storing raw reported
values + labelled derivations + fixtures from the owner's account (V4–V6).
(3) *Version-gated invisibility*: newer exercises vanish without error
(§4.6) — mitigated by pinning 41000, recording `versionCodeUsed`, and
never treating catalogue absence as deletion. (4) *Upstream
breakage/throttling*: unofficial API, code 98/1004 under bursts —
mitigated by bounded windows, budgets, backoff, visible sync failure,
and Recuerdos' cached copy remaining usable offline. (5) *Privacy*:
cross-member leakage of training history — mitigated by §8 rules +
two-principal release-blocker tests. (6) *Terms*: the Speediance API is
unofficial/unsupported in both existing projects; account risk is the
owner's pre-existing posture, unchanged by this design.

**Unresolved decisions** (registered in SPECIFICATION_REVIEW §3e):
U-29 acquisition path A vs B (owner + GMVoice scope); U-30 GMVoice
service-credential & contract versioning shape; U-31 load canonical
representation (milli-units vs decimal string) and unit confirmation;
U-32 telemetry persistence timing (v1 on-demand vs v1.1 stored);
U-33 health-import/manual inclusion details. **No ADR is opened** until
U-29 + V1/V2 land; INTEGRATIONS §7 records this discovery as the
evidence base.

**Explicit non-goals.** Building the integration or any Training code
now; modifying GMVoice; live Speediance calls; a general GMVoice API
programme (templates publishing, scheduling, WS control, Coach actions
are GMVoice's, not Recuerdos'); sharing workouts between members;
storing calculated metrics as observations; inventing cursors,
timestamps, units, or endpoints the evidence does not support;
medical/fitness advice claims; migrating the reference project or
GMVoice's retired Python code wholesale.

## 13. Verification of this discovery (git & docs)

- Recuerdos: started and finished on branch `2.0` at
  `c2094c265294fb38eb13ab060e2c50f45f69bcd1`; the only commit added is
  this discovery (`docs(training): define workout domain and data
  acquisition direction`). No production source, migration, API
  contract, schema, frontend code, or dependency changed.
- GMVoice: branch `main` at `0f23661a265383cbbdac103c01f6c144c3df5ca8`,
  untouched and clean throughout (read-only inspection).
- Reference project: shallow clone in `/tmp` at `38fc21f`, deleted
  after reading; not vendored.
- `make docs-check` run after edits (result recorded in the commit
  report). Application tests were **not** rerun — production code is
  untouched by design, and claiming otherwise would be false
  (TESTING_STRATEGY rule zero).
- Blockers encountered: none that stopped the discovery. The expected
  GMVoice branch `gm2-data-completeness` did not exist; actual `main`
  was inspected instead (§2). Live-account questions (V1–V12) remain
  open by design — this task explicitly forbade live calls.

## 14. M10.0.2 final decision (2026-12-12) — ADR 0012

Four bounded reviewers (domain, provenance/sync, privacy/security,
independent architecture) reviewed §§1–13 against the live spec set;
the lead reconciled conflicts into
[ADR 0012](decisions/0012-canonical-training-domain-and-provider-neutral-architecture.md).
This section is the final-decision record; §§1/12 remain the historical
discovery record except where ADR 0012 explicitly amends them.

**Decided (Accepted principles, ADR 0012 D1–D4/D6–D8):**

- **Canonical ownership, field-level:** Recuerdos owns permanent
  training records as system of record (normalized rows, derivations,
  lifecycle, feedback, access); the source remains authoritative only
  for reported fields as fetched, on covered-window evidence. History
  stays usable with GMVoice/Speediance down, auth failed, API changed,
  equipment changed, or source removed. This narrows INTEGRATIONS
  §1.3/I-10 for training (reviewers 2+4, blocker B1).
- **Provider-neutral model:** `origin_system='speediance'` ≠ `via`
  transport; identity `(household, source_account, origin_system,
  external_id TEXT)` survives an A↔B switch; kind-gated
  session→exercise→set occurrences; 7-class measurement taxonomy;
  comparability buckets; Recuerdos owns versioned derivations once.
  Telemetry storage, standalone catalogue/cardio/HR entities and
  per-exercise feedback are deferred shapes, not v1 entities
  (reviewer 4 cuts, adopted over §7.1's heavier shape).
- **Privacy:** private to the mapped user, no visibility column,
  subject-confirmed mapping (household owner cannot map another
  member — reviewer 3 F-1/F-6 supersedes §8.2's "household owner
  configuring"), reject-unmapped (no quarantine), per-mapping
  credential requirement, revocation cascade incl. credential.
- **Sync:** Recuerdos-owned covered windows (merged intervals, committed
  only after listing + upserts), list/detail hashes instead of invented
  `updated_at`/cursors, per-session atomicity, tombstone precedence
  `local_override > source_deleted > active` with source-deletion
  auto-resurrection (reviewer 2 R6/R9 refinements of §6.3 adopted;
  reviewer 4's GMVoice-echo authority reading rejected in favour of
  Recuerdos' conservative covered set).
- **Offline (v1):** persisted bounded session summaries + on-demand
  detail; feedback online-only (ADR 0009 D7 staging precedent);
  manual creation excluded; finance outbox patterns only, never reused
  unchanged (reviewer 4 B4 adopted over §9's looser "may reuse").
- **Payload archive:** purpose-limited, server-side, excluded from
  exports/AI/logs/search by construction; scope detail U-34
  (reviewers 1–4 converged on bounded-not-blanket).
- **AI (future):** deterministic owner-scoped tools per §11, principal
  never a tool argument, mandatory completeness metadata, notes
  excluded from external egress by default. `compare_periods` is kept
  (task requirement) despite reviewer 4's drop suggestion;
  `personal_records` folds into `exercise_progression`.

**Still conditional / unresolved (nothing here is validated):**

| Item | State |
|---|---|
| U-29 transport A (GMVoice history API) vs B (Recuerdos connector) | Open — Option A preferred **conditionally** (ADR 0012 D5: GMVoice approval + V2 + versioning conditions); blocks implementation |
| U-30 per-mapping credential + contract shape (requirement Accepted) | Open, V11-gated |
| U-21 mapping mechanism (subject-confirmation Accepted) | Open, refined |
| U-22 local-override semantics Accepted; confirmation UX open | Narrowed |
| U-31 canonical load representation | Open, blocked on V1/V5/V6 |
| U-32 telemetry persistence timing (v1 deferral Accepted) | Open |
| U-33 health-import exclusion / type-10 inclusion Accepted for v1 | Narrowed |
| U-34 payload-archive scope/cap/retention | New; blocks schema freeze |
| U-35 correction-overlay feature (storage rule Accepted) | New (feature only) |
| U-36 training offline working-set sizing | New; blocks Training v1 UI milestone |
| U-37 catalogue sync ownership/snapshot supersession | New, gated on V8 |
| V1–V12 (§10) | **All still open** — no live call made in M10.0.2; V1/V2/V11 gate D5/U-31. Speediance authentication is **not** validated |

**M10.0.2 verification:** starting state branch `2.0` at
`26e9a99659e72a6aad822800ae980276c35dfc5c` (clean tree, ahead 1 of
`origin/2.0` — preserved, not pushed). Documentation-only milestone:
no migration, Go struct, API endpoint, React component, or dependency
was created (AGENTS scope discipline); application tests were not rerun
because no code changed — `make docs-check` per commit slice is the
verification (exact final HEAD and commit list in the milestone
report). Reviewer findings are reconciled in ADR 0012; where this
section disagrees with §§1–13, ADR 0012 + this section govern and the
older text is retained as history.
