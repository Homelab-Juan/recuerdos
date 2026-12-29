# ADR 0025 — Embedding openGym: the authority matrix and the edge adapters

- **Status:** Accepted (owner 2026-12-29)
- **Extended:** ADR 0026 — the vendored program supersedes D1's sidecar-only
  stance for the lib + document schema (the pod retires at the end of S3);
  the authority matrix and the edge-adapter doctrine survive it.
- **Extends:** ADR 0022 (openGym training plane + Speediance bridge)
- **Related:** ADR 0016 (OkOK / health measurements), ADR 0019 (pyroclast,
  the AI foundation), ADR 0021 (Speediance cloud history + confirmed
  plan publishing)

## Context

ADR 0022 made openGym the house training plane and stood up the
Speediance→openGym bridge. The owner's follow-up (2026-12-29) asked how
much of openGym Recuerdos can actually embed — openGym already ships a
complete training UI and tracks weight — and how the five systems
(Recuerdos, openGym, Speediance, the scales, pyroclast) share datasets
without anybody re-typing anything. The owner's constraints: do not redo
openGym's UI, render openGym **inside** Recuerdos, extend it only at its
edges, and keep one source of truth per dataset with Recuerdos as the
household hub.

Facts established before deciding:

- **Weight ingestion is already live.** openScale is paired as a Recuerdos
  health device (2026-12-26, token pairing with old-credential revocation);
  OkOK keeps body-composition measurements (ADR 0016). openGym's own
  weigh-in entry is therefore redundant, not additive.
- **openGym's integration surface** (v1.4.7, verified in source): session
  cookie (`SameSite=Lax` by default — same-site subdomain requests carry
  it), scoped access tokens (`ogt_` prefix, per-category `off`/`view`/
  `apply`, `mergeScoped` write-merge semantics), signed outbound
  webhooks, state files. The web image ships `frame-ancestors 'none'` and
  `X-Frame-Options: DENY`; the CSP is overridable through the
  `CONTENT_SECURITY_POLICY` env the nginx template interpolates, while
  XFO is hardcoded in the template.
- **Same-site framing works:** `recuerdos.juancasa.party` and
  `opengym.juancasa.party` share a registrable domain, so a Lax session
  cookie survives the iframe; a one-time top-level sign-in is enough.
- **The calories gap is real:** openGym's workout model carries no
  calories/HR/telemetry; M13's raw archive does, keyed by the
  `speediance:<training_id>` provenance note the converter writes.
- openGym releases on a 1–2-week cadence with its own frontend stack;
  vendoring it would mean carrying a second UI codebase forever
  (ADR 0022 D1: clean AGPL + media-licence boundary).

## Decisions

### D1 — Authority matrix: one owner per dataset

| Dataset | Owner | Flow |
|---|---|---|
| History (sessions, sets) | **Recuerdos** (M13 / Speediance cloud) | Recuerdos → openGym (inbound feed); events → Recuerdos (webhook) |
| Weight | **Recuerdos** (openScale paired device) | Recuerdos → openGym's chart; openGym's own entry is redundant |
| Body composition | **Recuerdos** (OkOK, ADR 0016) | stays as-is |
| Calories / HR / telemetry | **Recuerdos** (sidecar, M13 raw archive) | served union-side in the PWA |
| Routines / plans / coach conversations | **openGym** (AI coach on pyroclast) | owner edits there; publish adapter → Speediance; webhook mirrors to Recuerdos |
| Machine execution | **Speediance** | publish adapter pushes; M13 syncs back |

Recuerdos stays the household system of record (AGENTS §2.3); openGym
keeps its UI and its coach. The seams are owned code at the edges, not
merged stores — that is the whole answer to "how do we mix all this
together".

### D2 — Embedding: iframe + one-time top-level sign-in

`/training/opengym` — a new section of the **training** domain (the
owner's "same domain") — renders `https://opengym.juancasa.party` in a
full-height iframe inside the PWA shell. The session comes from a
one-time **top-level** openGym sign-in; the same-site Lax cookie carries
into the frame, so nothing is typed twice. The chart overrides the
image's `CONTENT_SECURITY_POLICY` `frame-ancestors` to
`https://recuerdos.juancasa.party` (the default `'none'` blocks the
frame); `X-Frame-Options: DENY` stays in the template but CSP
`frame-ancestors` takes precedence in every browser the house uses.
The passkey ceremony inside a frame is the known risk; the page offers
the top-level sign-in as a fallback button. Local dev (`localhost:5173`)
is cross-site, so the frame shows openGym's own sign-in there.

openGym upgrades stay **image-tag bumps** — never a redo, never vendored
(ADR 0022 D1). The chart override diverges from the image default and is
documented at the override; an upstream PR making `frame-ancestors`
configurable is the native fix candidate.

### D3 — Edge adapters: owned seams, one slice each

- **E2 — inbound feed.** Go client against the scoped-token API: pull
  the state document with its revision, merge the Recuerdos-authoritative
  parts (history, weight — routines never touched), `PUT` with `baseRev`,
  409 → re-read + retry. Manual trigger first (M13 pattern), cron later.
  This is what makes "nothing manually added" true. **Shipped split
  (evidence-driven):** weight — the part only Recuerdos owns today —
  ships as the server route `POST /api/v1/integrations/opengym/feed`
  (`server/internal/opengym`, E2a); the history upsert ships in the
  tools module as `opengym-push` (E2b), because the exercise map and the
  converter live there and the server module cannot import them (the
  repo is three modules with no go.work).
- **E3 — outbound webhooks.** `POST /api/v1/integrations/opengym/webhook`:
  HMAC verify (`t=<secs>,v1=<hex>` over the raw body) + delivery-id
  idempotency; the four version-1 events mirror verbatim into
  `opengym_webhook_events`, owner-scoped when the instance has exactly
  one membership. **Shipped 2026-12-29**; training/health surfaces read
  the mirror when they need it (the events are openGym-originated, so
  they never overwrite a Recuerdos-authoritative row).
- **E4 — publish adapter.** openGym routines (scoped token) → plan JSON →
  the existing M13 confirmed-publish path (exact preview + explicit
  confirm + create-only + unknown-outcome rules). The coach's edits
  reach the iron without touching it twice. **Shipped 2026-12-29** as
  `speediance-cli opengym-plan`: the map read backwards (openGym
  catalogue ids → Speediance library ids), openGym's mode vocabulary
  (reps/time/cardio→seconds) converted into the frozen plan shape,
  customs skipped-and-counted (no Speediance counterpart, never
  invented), one plan file per routine for `push <plan.json>`.
- **E5 — sidecar enrichment.** Calories / HR / telemetry from M13's raw
  archive joined via the `speediance:<id>` provenance note; the PWA
  serves the union. openGym untouched. **Shipped 2026-12-29** at its
  true seam: calories and volume already live per session in Recuerdos'
  API (M13 archives them), so the slice is the PWA surfacing them —
  a Calories column in workout history and the sidecar line in the
  workout detail, labelled as the fields openGym does not store.
  Per-set HR/telemetry ride `provider_reported` unchanged; the
  `speediance:<id>` join key stays the bridge for openGym-originated
  workouts until a second surface needs it (deferred, not lost).

### D4 — Profiles map 1:1 to the principal (for now)

openGym profiles ↔ Recuerdos principals one-to-one; household expansion
(a second gym-goer) is deferred until a second person asks.

## Consequences

- The PWA gains a visible openGym surface inside the training domain;
  the domain's mobile tab bar grows a fifth item (labels stay short).
- The chart carries one documented divergence from openGym's image
  default (the CSP override); every upgrade must keep it.
- Four new owned seams (E2–E5), each independently verifiable and
  committed; none of them merges a store or forks openGym.
- openGym's own tests stay green untouched — the override lives in our
  chart, and their `csp.test.js` asserts the image default, not ours.
- Operator steps unchanged: pyroclast rebind (`PYROCLAST_BIND=0.0.0.0
  PYROCLAST_ALLOW_LAN=1`) unlocks the coach; the webhook receiver
  (E3) is what finally activates `INTEGRATIONS=webhook`.
