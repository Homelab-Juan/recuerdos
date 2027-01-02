# ADR 0021 — Speediance cloud history and confirmed plan publishing

## Status

**Accepted for implementation by the owner's feature request (2026-12-26).**
Provider behavior is **not validated**. On 2026-12-26 the owner explicitly
authorized a single-user test rollout and their own account-login test before
the remaining checks below. This is a risk acceptance for self-testing, not
compatibility evidence or a production-support claim. No agent has used
Speediance credentials, made a live request, or communicated with a physical
device.

This ADR amends only the transport-selection and publishing boundaries in
[ADR 0012](0012-canonical-training-domain-and-provider-neutral-architecture.md):
the maintained CLI fork is selected for implementation, and template creation
is allowed as a separate, explicit PWA capability. It does not change ADR 0012
D1–D4 or D6–D8, introduce GMVoice, or authorize machine control. The
unimplemented AI runtime remains outside scope.

## Context

GMVoice does not expose a usable history API. The owner requested an
account/cloud-only Speediance integration using the existing `speediance-cli`
fork, with owner-private imported history, Recuerdos-authored plans, and
explicitly confirmed publishing. Physical Gym Monster communication remains
out of scope. ADR 0012 D5′/D5″ provide the narrow read-only fork behavior but
previously left the transport Proposed and excluded the CLI `push` capability.

## Decisions

### D1. Select the pinned CLI fork for account-cloud acquisition

- The vendored source is pinned at
  `tools/speediance-cli` revision
  `a4b5ed2f219f863145c590563d56765b6a052763`.
- Recuerdos builds three separate capabilities: explicit provisioning,
  read-only synchronization (`recuerdos_readonly`), and plan publishing.
  The sync executable cannot log in or make provider writes. Sync uses only
  the owner-bound token previously created by an explicit connection action.
- The Recuerdos API remains the canonical store. Monthly date windows are
  listed as raw provider rows; each session detail is fetched and retained
  internally. A window is covered only after complete listing, detail
  processing, and database commit. Failed/incomplete windows do not advance
  coverage.
- Provisioning credentials are ephemeral. Recuerdos stores only the
  provider token and external account identity per connection, outside
  SQLite, under restrictive file permissions. Region is pinned per
  connection. Reconnect is an explicit user action; no background login or
  sync-triggered reauthentication is allowed.

  **Amended by [ADR 0030](0030-opt-in-speediance-credential-custody-and-auto-reauth.md)
  (2026-12-31).** Ephemeral credentials remain the default. A user may
  explicitly opt in (`remember: true`) to per-connection, server-side
  encrypted credential custody; only then may the server perform a
  bounded, rate-limited credential-backed re-authentication on an explicit
  authentication rejection or missing/account-mismatched token, parking on
  failure without loops. The sync CLI itself still never logs in.

### D2. Preserve owner-private history and honest data semantics

- Training records, annotations, plans, preferences, status, and provider
  identity are scoped to the authenticated owner in server queries. A
  household member receives the same hidden-resource response as for a
  missing resource.
- Completed sessions remain immutable source records. Recuerdos annotations
  and plans are separate owner-authored records.
- Provider payload archives stay internal. Owner-facing summaries/details
  and typed tool results expose only the normalized DTO and allowlisted
  reported fields, not the archived list/detail JSON.
- Provider timezone and reported load units are not currently reliable
  enough to infer: timestamps are treated/labeled as UTC and load units are
  shown as unverified. No physical-device path, local workout dispatch, or
  completion-history mutation is implemented.

### D3. Permit only previewed, explicit future-template publication

- Publishing is a separate capability from read-only history sync and uses
  the dedicated `recuerdos-publish` executable. It may create a future
  provider template and optionally reserve a calendar date. It cannot edit
  or delete an existing remote template and cannot change completed history.
- The PWA first requests a dry-run preview, displays the exact payload, and
  requires a separate confirmation action. If the optional schedule date is
  changed, the PWA must refresh the preview before confirmation. The server
  checks the expected local plan revision and requires explicit
  authorization on the authenticated, CSRF-protected request.
- Publishing is not exposed as an AI tool. The current typed Training tool
  registry is a read-only seam; no conversational AI provider/orchestrator
  is implemented.
- Publish attempts are persisted before the remote call. A known auth
  rejection may be retried only after the owner reconnects. A possibly
  completed/unknown outcome blocks another remote create and blocks local
  deletion; it requires manual verification. There is no automated
  duplicate retry. Existing-template update/delete and automated recovery
  are deferred.

  **Amended by [ADR 0030](0030-opt-in-speediance-credential-custody-and-auto-reauth.md)
  (2026-12-31).** When the owner opted into remembered credentials, an
  explicit provider auth rejection may be followed by one bounded
  credential-backed re-authentication and a single retry of that publish
  attempt; unknown outcomes are never retried and never trigger re-auth.
  The duplicate-creation and manual-verification safeguards above are
  unchanged.

  **Addendum (2026-12-30, harness era).** The M1c proposal gate
  (ADR 0026 S5b; ADR 0027) amends the "Publishing is not exposed as an AI
  tool" bullet above: `publish_plan` is now a proposal-gated write in the
  typed training registry. A write call inside a run is captured into the
  run's proposal — never executed in-run — and the person's confirmation
  on the proposal card is the explicit authorization D3 demands; the tool
  carries it into `Publish` as the authorized path. The M13 create-only
  rules are unchanged: the attempt persists before the remote call, a
  known auth rejection retries only after reconnect, an unknown outcome
  blocks another remote create and local deletion, and there is no
  automated duplicate retry. Remote template update/delete remains
  deferred until the provider checks say otherwise.

### D4. Validation gate and owner-authorized self-test exception

This implementation does not prove that `App_type: SOFTWARE` authentication
preserves the official Gym Monster 2 session, that the selected region/device
settings match the owner's account, or that published templates are
compatible with the owner's equipment/catalogue. The owner has overridden the
original pre-deployment gate for a single-user test of this Recuerdos instance,
including an owner-operated cloud login. The owner accepts the unresolved
possibility that `App_type: SOFTWARE` may affect the official app session.
The rollout was applied on 2026-12-26; see
[`DEPLOYMENT_AND_OPERATIONS.md`](../../DEPLOYMENT_AND_OPERATIONS.md) §10.
This exception is not validation and does not authorize claims of GM2
compatibility or broad production support. V1, V3–V10, V12, the CLI GM2 dry
run, and V2′ session non-displacement remain open; a failed check does not
trigger an automatic GMVoice fallback. The implementation agent must not
enter credentials or initiate live Speediance calls. Publishing still
requires the PWA's exact preview and explicit user confirmation. The owner
also directed removal of all Recuerdos namespace egress policies for this
self-test; this temporarily removes the app-level outbound network boundary
and is not a recommended steady-state security posture.

## Consequences

- ADR 0012 D5′ remains the history-transport boundary; its old publishing
  exclusion now means publishing is outside that transport. This ADR is the
  separate authorization for a narrowly scoped plan-create capability.
- Implemented code and migration `00012` do not imply successful real-account
  authentication, production deployment, or Gym Monster 2 compatibility.
- Training collections are principal-scoped OPFS mirrors. Reads may show
  stale cached summaries/plans offline; workout detail is fetched on demand.
  Plan/annotation/preference mutations are online-only and are not registered
  in an offline outbox.
- The release checklist must keep the unknown-publication/manual-verification
  procedure visible. Never retry a remote create merely because the client
  did not receive a response.
- Any expansion to remote template edits/deletes, automatic plan publishing,
  device control, AI-triggered writes, or household-shared training data
  requires another ADR.

## Addendum (2027-01-02): provider records without id are non-machine activity

The live self-test (21 consecutive failed runs, `last_error_class=contract`)
showed the cloud `userTrainingDataRecord` list mixes machine sessions with
watch/Apple-Fitness-style records (e.g. treadmill walks mirrored from Apple
Health) that carry neither `trainingId` nor `id` and have no detail endpoint.
The prior implementation aborted the whole window on such rows ("list row
missing provider id"), so one non-machine record made every sync fail and no
window was ever covered.

Owner decision (2027-01-02): those records are Apple Health activity and must
never be archived from Speediance — Apple-side activity reaches Recuerdos only
through the iOS HealthKit path, never through the Speediance bridge. Sync now
skips rows without a positive provider id and counts them (`skipped` in the
sync result; `training_connections.last_skipped`, migration `00035`), while
truly malformed rows still fail the run as `contract`. Only machine sessions
with a provider id are imported and detail-fetched.
