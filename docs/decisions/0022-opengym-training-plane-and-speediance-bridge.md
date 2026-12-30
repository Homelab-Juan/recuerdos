# ADR 0022 — openGym as the house training plane, and the Speediance bridge

## Status

**Accepted by owner decision (2026-12-28/29).** The owner found
[openGym](https://github.com/DuarteSantos8/openGym) (AGPL-3.0, self-hosted gym
tracker, 28k★, shipping releases every 1–2 weeks) and directed: openGym is the
house **training plane** — "openGym wins at the UI for training domain" —
while Recuerdos remains the household brain (finance, health, identity,
memory) and the integration hub. The same-day integration questions fixed the
remaining parameters: kg units; a GM2 machine (read path verified at
`device_type=1`); AI-curated exercise mapping with openGym's catalogue as the
source of truth; cardio/totals-only sessions as summary rows, never dropped;
and a one-click sync cadence with the headless writer deferred.

## Context

Recuerdos' AI-personal-trainer plan (ADR 0019, slices 2a/2b) was about to
build inside the Go server what openGym already ships and tests: a
5,632-exercise catalogue, the progression engine, mobile logging, and an AI
Coach that speaks any OpenAI-compatible endpoint — pyroclast, the household
LLM, is exactly that (keyless on the LAN; the Coach even warms its prefix
cache by itself). Embedding openGym therefore buys the training AI and the
catalogue without new machinery. The Speediance machine keeps feeding
Recuerdos via M13 (ADR 0021), and the owner does not log manually — so the
existing Speediance history must reach openGym without hand-entry, and the
two apps must coexist without one becoming a shadow of the other.

## Decisions

### D1. openGym runs as a sidecar app on the homelab k8s cluster

Deployed through the `Homelab-Juan` GitOps repos: `apps/home/opengym` +
`charts/opengym` in `argocd-apps-k8s` (commit `a598faf`), the `opengym`
namespace added to internal-gateway's allow-list in `argocd-infra-k8s`
(commit `8828164`). Images pinned `ghcr.io/duartesantos8/opengym-{api,web}:1.4.7`
by tag+digest (the registry tags carry no `v`); LAN-only at
`https://opengym.juancasa.party`; `./data` on a 2Gi Velero-backed PVC;
`FIRST_USER_ADMIN=1` (the owner's first profile is the admin — the AI Coach
card lives behind it); `ALLOW_GUEST=0`; `INTEGRATIONS=webhook` +
`INTEGRATIONS_ALLOW_LAN=1` prepared for the receiver slice.

**No code vendoring into Recuerdos**: the AGPL boundary stays clean (a
service, not a library), and the Gym Visual media licence covers
self-hosted openGym — not a Recuerdos embed.

### D2. The Speediance→openGym bridge is `speediance-cli opengym-export`

A read-only command in the pinned CLI (the M13 no-login/no-write invariant
holds; it ships in both CLI builds, so the in-cluster `speediance-sync`
carries it): the full history becomes **openGym's own export dialect** (a
`WORKOUT_COLUMNS` subset — `exercise_id` + `set_type` make the importer's
detectSource read it as openGym's own: exact catalogue-id round-trip with
no name-matching fallback; full `start_time` stamps keep same-day sessions
separate; watch/summary durations ride `seconds` as timed sets). One row per
logged set; totals-only sessions (freestyle Free Lift, rowing/ski)
**and watch/health records** (the session list mixes them in — no trainingId,
no detail) become summary rows, never dropped. Decoding follows API_NOTES
§2–§6: `completionMethod` is pointer-decoded (absent = reps; explicit 0/2 =
duration), Vita reads the positional level series, per-rep weight arrays
collapse to the modal load (`leftWeights`/`rightWeights` over cable tension)
with an honest set note when the load changed mid-set, and a set with no
trace of work (time 0, reps 0, distance 0) is omitted. Every workout note
carries `speediance:<training_id>` (or `speediance:health:<record id>`) — the
provenance key Recuerdos dedups on. openGym's import is day-idempotent
(`mergeImport`: existing days win), so re-exporting only ever adds new days.
Cadence: **one import click** (owner or agent runs the export); the zero-click
headless writer (scoped `ogt_` token + `PUT /api/token/data`) is deferred
until the click proves annoying.

### D3. The exercise map is AI-curated; openGym's catalogue is the source of truth

`internal/opengym/exercise-map.json` (embedded in the binary; `--map`
overrides) maps the Speediance vocabulary onto the live openGym v1.4.7
catalogue — the rich-signal pass (`library --details`: main + secondary
muscles, named equipment, set kind, laterality) plus a **thorough second
pass** (2026-12-29) on the customs the first import created: 9 of its 18
resolved via qualifier-stripping (posture/equipment/load — the v2
precedents) and catalogue-family reasoning, and the 6 session-only names
it touched were added to the map. A later curation pass (2026-12-29,
E2b) added the three cardio-summary names the watch/health rows carry
(Running / Walking / Cardio) so the headless push references the same
catalogue identities the importer name-matches (10677 / 2258 / 3708).
The map now carries **933 entries**
(922 library + 11 session-only): 52 exact / 643 near / 66 alias / 172
custom, **753 unique mapped names**; every resolved entry carries its
reasoning and the alternative entry in its note (e.g. Belted Calf Raise →
*bodyweight standing calf raise*, belt = load qualifier; Superman
W(Lying) → *superman w*). Mapped rows carry openGym's `exercise id`
zero-padded to the catalogue's minimum width 4 (`0085`) — an exact
`EXIDX` hit, not a name-matching fallback. Unmapped names import as
custom exercises — nothing drops — and the owner remaps the few that
matter in openGym's UI, where the pick is remembered as an "Other name"
forever. The catalogue was re-verified live from the web pod's bundle
(5,632 entries, cross-checked against the v1.4.7 clone — name-identical);
the map is regenerated by explicit mapping passes (`speediance-mcp`'s
`summarize_exercise`/`kind_of` semantics as the reference), never by the
converter. The owner's reviewable copy: `~/Downloads/exercise-map.csv`
(930 rows).

**Freshness mechanism (2026-12-30 pass).** `speediance-cli remap-report`
now diffs the live library (the rich `library --details` walk, or a dump via
`--library`) against the embedded map and an embedded openGym catalogue id
set (`internal/opengym/catalogue-ids.json`, generated from the server's
catalogue; a guard test pins it against drift) and classifies every finding —
unmapped / stale / aliased (the catalogue's alias table documents the
replacement) / retired / custom. The first pass ran it live (EU,
device_type=1): **922 library exercises, 0 unmapped, 0 stale, 0 aliased,
172 custom, 11 retired** — the map is current; the numbers above stand. The
11 retired are the three cardio-summary names (the watch/health rows carry
them; no library exercise does) plus eight names that left the account
between captures — all **kept**: history re-export and the frozen plans
still reference them, and pruning is a pass decision, never automatic.
Review artifact: `~/Downloads/exercise-map-remap-2026-12-30.csv` (183
rows). Cadence stays on-demand passes (owner decision 2026-12-30) — no
runtime staleness flag; the report command *is* the freshness mechanism.

### D4. Both feeds keep flowing; openGym wins the training UI

Speediance→Recuerdos (M13: machine sessions, raw list/detail archive internal)
and openGym→Recuerdos (signed webhooks: `workout.finished`, `workout.pr`,
`weighin.logged`; HMAC-SHA256 + stable delivery ids → the receiver's
idempotency key) coexist. The webhook receiver is the next slice; until it
exists, openGym events stop at openGym. The owner trains and logs in
openGym; Recuerdos keeps the household view and the cross-domain AI
(ADR 0019/0021 slices — `server/internal/ai` stays the household-level
assistant, openGym's Coach owns training coaching).

### D5. The AI Coach runs on pyroclast — the deferred reachability item becomes real

openGym's Coach accepts any OpenAI-compatible endpoint, keyless on the LAN.
pyroclast binds `127.0.0.1` on Juan-PC today, so the Coach step requires the
operator rebind (`PYROCLAST_BIND=0.0.0.0 PYROCLAST_ALLOW_LAN=1` — the launcher
refuses a non-localhost bind without the flag) and the endpoint set in
openGym's admin card (`http://10.50.1.34:8083`). This is the k8s→desktop
reachability decision ADR 0019 deferred; it is now a concrete, owner-performed
step, recorded in the homelab values comments.

### D6. Honest failures and fragment policy

Sessions the cloud no longer serves in any namespace (4 of 76 at the first
export: one July stretching fragment + three old-era programs) are counted
and reported with their ids, never silently dropped. Fragments import
as-is — partial history is still history — and the owner's M13 raw archive
remains the lossless record.

## Consequences

- openGym is live: Argo CD `opengym` app Synced/Healthy, both pods running,
  HTTPRoute bound, PVC bound (verified 2026-12-29).
- The first export exists: **576 rows** (37 resolved sessions — 18 program,
  17 course, 2 free — + 35 watch/cardio summary rows; 88 of 97 exercise
  identities mapped, 522 of 576 rows carrying an exercise id) at
  `~/Downloads/opengym-history.csv` — the reviewable map copy lives at
  `~/Downloads/exercise-map.csv` (933 rows) — **verified through openGym's
  own importer** (`parseImportFile` @ v1.4.7, run in Node against the real
  file: source "openGym", 70 workouts, 571 sets, 517 matched, 9 custom
  exercises created, 5 no-signal rows skipped); the owner imported it
  2026-12-29. The headless half landed the same day: `opengym-push`
  builds the same 70 workouts from the same rows and upserts them into
  the state document by provenance note (dry-run verified against the
  live cloud: 9 customs, importer parity).
- Live-cloud facts recorded while verifying (GM2 account, EU region — the
  CLI default `Global` hits the wrong cluster): GM2 session reads work at
  `device_type=1` (the `device_type=2` catalogue is disjoint and referenced
  by no session); the live library equals the committed 921-entry snapshot
  byte-for-byte; session tokens live ≲3 days, so the in-cluster M13 sync
  needs the owner's PWA reconnect to re-arm (reported separately).
- `opengym-export` docs: SKILL.md (+ the three harness mirrors, synced),
  MACHINE_CONTRACT §6 + command table, README; `RECORDER_BINARIES.sha256`
  regenerated with the source change.
- Next slices: the openGym→Recuerdos webhook receiver; the Coach→pyroclast
  configuration (after the D5 rebind); the headless writer only if the click
  proves annoying.
- No U-item closes here; ADRs 0019/0020/0021 stand. ROADMAP milestone 14's
  AI story gains a third leg (openGym's Coach) — the milestone row is amended
  where the AI slices are recorded, not here.
