# ADR 0036 — Session-authenticated first-party health ingest and embedded scale acquisition

## Status

**Accepted (owner-directed, 2027-01-01).** Amends ADR 0013 D3 (the
per-device ingestion credential is no longer the exclusive ingest path),
ADR 0035 §1 (v2 ingest accepts first-party session auth in addition to
the device-credential seam) and the Milestone 10 exit gate
("native openScale pairing/sync client" is superseded by embedded
acquisition). ADR 0014's frozen v1 contract, ADR 0033's bearer session
transport and every health privacy invariant are unchanged.

## Context

The device-credential seam (ADR 0013 D3, M10.6/M10.8) was designed for a
world in which the only native health clients were **session-less
acquisition apps** (OkOkScale): a short-lived pairing token confirmed by
the logged-in owner bridges into a write-only `hdev_` credential bound to
one active installation per owner. That model delivered real properties —
logout-independent upload, a scoped ingest secret, per-pairing owner
scope — but it is the wrong tool for a **first-party, session-authenticated
client**:

1. The owner already proved their identity by logging in; minting a second
   credential and pasting a pairing code is ceremony without security
   value (owner-reported friction, 2027-01-01).
2. The one-active-installation-per-owner rule actively breaks multi-device
   use: pairing an iPad would revoke the iPhone's credential.
3. OkOkScale as a separate app is being retired by owner decision: the
   owner wants one native app ("the iOS version is just a frontend to the
   DB in my homelab") for health tracking, HealthKit and scale acquisition.

The native iOS client (ADR 0033/0034/0035) already holds a valid opaque
bearer session (ADR 0033) and is the intended sole native client going
forward.

## Decision

### 1. Session-authenticated first-party ingest (additive auth seam)

- `POST /api/v1/health/measurement-events` (v1, frozen body contract) and
  `POST /api/v1/health/events` (v2, ADR 0035) accept **two**
  authentication modes on the same route:
  - **First-party session** — `Authorization: Bearer <session token>`
    resolved by the existing identity service (the same seam
    `PrincipalFromRequest` uses; no duplicated session logic in the health
    package). The resolved owner/household are server-derived exactly as
    for device credentials; request bodies never carry them.
  - **Device credential** — the unchanged `hdev_` seam (legacy acquisition
    apps; generic byte-identical 401 invariant preserved).
- The `Authorization` header **shape** selects the path (`hdev_` prefix →
  device resolver; any other bearer → session resolution). There is no
  fall-through between modes and no unknown-vs-revoked oracle beyond the
  existing generic errors. An absent or unusable credential fails closed
  (generic 401); an invalid session bearer fails closed per the identity
  service's own semantics.
- **Cookie sessions are not added to ingest routes**: ingestion is a
  native-client path; the PWA remains read-only for health (unchanged).
- Owner scoping, idempotency semantics (`eventId` + resolved principal;
  replay survives credential rotation because a changed credential
  resolving to the same principal is the same idempotency principal —
  store.go invariant), audit model, fail-closed mounting and the frozen
  v1/v2 wire contracts are **unchanged**. No migration, no new table, no
  new service.
- Amendment to ADR 0013 D3: subject confirmation for ingest is satisfied
  by a valid server-side session (the same confirmation the pairing flow
  used, one step earlier); the pairing-token bridge remains available for
  genuinely session-less devices and is unchanged.
- Subject-binding provisioning: because the session *is* the subject
  confirmation, the session path idempotently provisions the owner's
  active `okok` health binding on first ingest (no device slot). This
  keeps attribution's existing invariant — every event attributes to an
  active owner binding — with no migration and no new tables. Session-
  provisioned events carry `attribution_status = bound_profile_asserted`
  (the accepted T-21 residual for slot-less ingestion); a presented
  `deviceSlot` against a slot-less binding still fails attribution
  closed. An existing binding (device pairing or an earlier session
  ingest) is never clobbered; the device-credential path never
  provisions. A session-authenticated owner can still pair a device
  afterwards (the pairing flow replaces the provisioned binding in one
  transaction, as it replaces any other).

### 2. No installation cap on the session path (multi-device)

- Session-authenticated ingest has **no per-owner installation limit**:
  every device holds its own session, exactly like the PWA. iPhone, iPad
  and any future device simply log in.
- The device-credential binding keeps its legacy one-active-installation
  semantics (unchanged code path).
- HealthKit multi-device: HealthKit data syncs across devices via iCloud;
  the v2 builder's deterministic content-derived `eventId`s make identical
  samples uploaded from two devices collapse to a server-side replay for
  the same principal. Scale acquisition is captured by whichever device is
  with the scale; provenance records the acquiring device through existing
  fields (v1 ADR 0014 provenance grammar; v2 `source.deviceName` /
  `sourceBundleId`). No new server fields.

### 3. Embedded scale acquisition (OkOkScale absorbed, app retired)

- The native Recuerdos iOS client **absorbs** OkOkScale's acquisition
  stack: BLE scale scan/connect, OKOK protocol parsing, the frozen
  client-calculated composition math (`OkOkV2Lib` port), stable-reading
  finalization (V13–V20 audit rules), local durable measurement history,
  profile-snapshot provenance (ADR 0014 D2.5), the **v1 frozen
  measurement-events payload builder**, the queue-before-send outbox and
  the Apple Health write mapping (bodyMass, bodyFatPercentage,
  leanBodyMass).
- The embedded client emits the **same v1 wire payloads** OkOkScale emits
  today (client-normalized kg/Ω, frozen composition values with
  `calculationLocation=native_client` + `calculatorId`, frozen profile
  snapshots, scale provenance tokens). The v1 contract is not amended;
  only the auth seam of §1 changes.
- Upload uses §1 session auth; the pairing/device-credential flow is not
  used by the embedded client (it remains for legacy devices and the PWA
  Settings revoke/status surfaces are unchanged).
- **OkOkScale is retired as a product** by owner decision (2027-01-01).
  Its repository (`/home/juanr/Proyectos/openScale`) is untouched — a
  separate project — but is no longer maintained against Recuerdos; its
  server-side device binding can be revoked through the existing revoke
  flow. Milestone 10's "native openScale pairing/sync client" exit gate is
  superseded by "embedded acquisition in the native client".

### 4. What does not change

- Health reads remain session-only and owner-scoped (hidden ≡ missing).
- H-1 (health private to its owner), no household aggregates, no health
  SSE hints to other members.
- The device-credential seam itself (issue/exchange/revoke/status) for
  legacy acquisition devices.
- ADR 0012/0020/0021 (Training boundaries), ADR 0016 (OkOK cloud pull
  provider — a separate server-side provider path, unaffected).

## Consequences

- **Positive:** login-and-go first-party ingest; multi-device support
  without revocation churn; one native app for HealthKit + scale +
  everything else; one less secret in the Keychain for the first-party
  path; the OkOkScale duplication (its own HealthKit/outbox/history
  stacks) collapses into the tested RecuerdosCore architecture.
- **Negative / risks:** the server gains a second auth mode on two
  security-sensitive routes — mitigated by the shape-selects-path rule,
  the unchanged generic-401 invariant and a two-principal test matrix for
  both modes. The BLE acquisition path can only be verified on the owner's
  real scale: **no real-scale claim until the owner runbook is executed**
  (same evidence boundary as the HealthKit physical-device items in
  OFFLINE_AND_SYNC §14). Porting ~4–5K LOC of OkOkScale core requires its
  test suite to be ported and green on Linux before any claim.
- **Migration/rollout:** server slice is additive (no migration); rollout
  follows DEPLOYMENT_AND_OPERATIONS §10. The old image ignores the new
  auth mode only if the client keeps using device credentials — the client
  switch ships with the app, and the device seam remains meanwhile, so
  there is no hard cutover.
