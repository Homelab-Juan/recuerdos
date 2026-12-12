# ADR 0001 — Bootstrap scope, documentation gap, and verified TanStack package names

- **Status:** Accepted (bootstrap, 2026-12-12)
- **Context commit:** `539f672a` ("Initial commit") on branch `2.0`, one commit ahead of `origin/2.0`

## Context

The bootstrap prompt and `README.md` describe a full specification set
(`PRODUCT.md`, `DOMAIN_MODEL.md`, `SECURITY_AND_PRIVACY.md`, `OFFLINE_AND_SYNC.md`,
`API_CONTRACT.md`, `DEPLOYMENT_AND_OPERATIONS.md`, `TESTING_STRATEGY.md`,
`ROADMAP.md`, `REFERENCES.md`, `DESIGN.md`, `AI_ARCHITECTURE.md`,
`INTEGRATIONS.md`, `DATA_GOVERNANCE.md`, `DECISIONS.md`, `docs/decisions/*.md`,
`prompts/BOOTSTRAP.md`).

**Evidence (verified 2026-12-12):** the clean repository at `539f672a` contains
only `README.md`, `AGENTS.md`, and `ARCHITECTURE.md` (plus tracked CodeGraph PID
files from the prior cleanup commit `14dec653`, which removed the previous
Recuerdos codebase). None of the referenced specification files exist on any
branch (`2.0`, `master`, `origin/*`). They were never authored in this
repository; inventing their content during bootstrap would fabricate product
and security decisions.

## Decision

1. **Source of truth for bootstrap:** `README.md`, `ARCHITECTURE.md`,
   `AGENTS.md`, and the bootstrap prompt itself (which restates the offline,
   idempotency, scoping, and slice/acceptance requirements in detail).
   `README.md` is corrected to mark every absent document as *planned, not yet
   authored* and to remove dead links, rather than silently diverging.
2. **Clean rebuild confirmed:** no previous Recuerdos code or data is copied or
   migrated (per `AGENTS.md` §2.1). The old Expo/Convex codebase was already
   removed by `14dec653`.
3. **Verified TanStack package names (npm registry + official TanStack DB docs,
   2026-12-12):**
   - `@tanstack/db` `1.0.0-rc.1.8`, `@tanstack/react-db` `1.0.0-rc.1.8`,
     `@tanstack/browser-db-sqlite-persistence` `1.0.0-rc.1.8` — pinned as a set.
   - The Query Collection adapter is `@tanstack/query-db-collection` (v1.5.4)
     exporting `queryCollectionOptions`. There is **no**
     `@tanstack/query-collection-adapter` package on npm (404). `ARCHITECTURE.md`
     wording "TanStack Query Collection adapter" is retained as a generic name.
   - `@tanstack/offline-transactions` v1.2.1; its `react-native` /
     `@react-native-community/netinfo` peer deps are `optional: true` and are
     not installed for the web build.
   - `@journeyapps/wa-sqlite`: latest is 2.0.11, but
     `@tanstack/browser-db-sqlite-persistence@1.0.0-rc.1.8` declares peer
     `^1.4.1`. Pin **1.4.1** to satisfy the peer contract; revisit when the
     TanStack package widens its peer range.
4. **`syncMode: 'on-demand'` is not used for the offline working set.** Official
   TanStack DB SQLite-persistence documentation states verbatim: *"An on-demand
   cache is not yet a certified offline snapshot."* Bootstrap (and, until that
   changes, the product) uses **eager, bounded** synced collections wrapped in
   `persistedCollectionOptions`, with `initialRender` network-first timeout.
5. **Collection persistence coordination ≠ outbox leadership.** Confirmed in
   official docs: `BrowserCollectionCoordinator` (Web Locks + BroadcastChannel)
   coordinates OPFS SQLite across tabs, while `@tanstack/offline-transactions`
   elects its own outbox leader independently. Both are configured separately.

## Consequences

- Bootstrap proceeds in the four ordered slices of the prompt; finance domain,
  authorization, and GMVoice are explicitly out of scope.
- The absent specification documents must be authored (or the references to
  them removed) before the milestones that depend on them; this ADR is the
  record of why they are missing.
- TanStack DB remains release-candidate (`1.0.0-rc.1.8`); exact versions are
  pinned together and upgraded only as a tested set (`AGENTS.md` §3).
