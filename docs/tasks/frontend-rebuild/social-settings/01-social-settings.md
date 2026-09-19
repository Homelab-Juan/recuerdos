# Social + settings batch — visual rebuild over KEPT queries

Plan: `docs/architecture/FRONTEND_REBUILD_PLAN.md` §2.6, §2.7, §6.6. Module
map: `docs/architecture/social.md`.
Branch: current branch `frontend-rebuild-fitness` (cumulative rebuild line;
never merged/pushed).

Binding: SOCIAL IS SERVER-AUTHORITATIVE BY DESIGN — no SQLite tables, no
repositories, no `enqueueWrite`/`TABLE_MAP` entries (social.md §6 Q7).
Rebuild the UI against the existing Convex queries directly; do NOT "fix" it
into the local-first path. SETTINGS = user profile + theme; sync internals
untouched (read-only `sync_logs`). No Convex backend behavior change (plan §8).

## Current social/settings hooks (7)

| Hook | Role | Consumer(s) |
|---|---|---|
| `social/hooks/useSocialHub` | Convex queries + mutations: hub state (friend/incoming/outgoing rows, send/accept/decline request, copy user ID, invite redemption) | `SocialHubScreen` (`app/social/index.tsx`) |
| `social/hooks/useFriends` (+ `useUserPublicProfiles`) | Convex friend + public-profile reads (visible-gated) | `SocialHubScreen` (indirectly), the 4 finance share-modal hooks (finance slice 3 — shared Convex reads, unchanged) |
| `settings/hooks/useUserSettings` | user profile, sign-out, ingestion secret | `SettingsScreen` (`app/settings/user.tsx`) |
| `settings/hooks/useSyncStatus` | sync status indicator | `SettingsScreen` |
| `settings/hooks/useDatabaseExport` | database export | `ExportDatabaseCard` |
| `settings/hooks/useSyncLogsExport` | sync-logs export (read-only `sync_logs`) | `SyncLogsCard` |
| `settings/hooks/useRestore` | restore controller | `SettingsScreen` |

## Hook verdicts (binding, plan §2.6/§2.7) + resolution

- **Social**: `useSocialHub` → **KEEP** pending per-screen audit (single Convex
  query/mutation surface — exactly the shape §2.6 wants: "rebuild the hub UI
  against existing Convex queries"). `useFriends` / `useUserPublicProfiles` →
  **KEEP** (shared with the finance share modals — do not fork).
- **Settings**: `useUserSettings`, `useSyncStatus`, `useDatabaseExport`,
  `useRestore`, `useSyncLogsExport` → **KEEP** pending per-screen audit; visual
  rebuild only. Sync internals untouched.
- Identity/auth flows (`app/auth/*`, `app/oauth/callback`) are OUT OF rebuild
  scope except visual alignment via tokens.

Visual rebuild: `useTheme()` tokens only, no hardcoded colors; user strings in
`i18n/es.ts` + `i18n/en.ts`; standard screen shell (Screen/Header) from
Foundation; desktop = detailed view, mobile = summarized.

## Tests that gate this (must not become NEW failures)

- `useRestore.test.ts` (the only settings test — keep green).
- `spendingByHourStore`-adjacent finance share tests are finance's, not this
  batch's. No social test files exist — do not add new test files beyond
  re-pointing; visual rebuild only.
- Baseline: 15 failed / same 10 files (see Gates). No new failing file.

## Sub-batches (each independently shippable, gate after each)

### A — social hub visual rebuild
`SocialHubScreen` over the KEPT `useSocialHub` (+ `useFriends`): standard
shell, add-friend + friends-list + pending-requests cards via tokens; desktop
detailed / mobile summarized; the known C5 error-alert state
(NAVIGATION_IA_FINDINGS problem 4 — stale `listFriends` code on the dev
deployment) is a DEV-DEPLOYMENT issue, not a nav issue — verify it clears on
the current dev deploy, do not "fix" it by changing the query.

### B — settings visual rebuild
`SettingsScreen` (profile + theme + sync cards: `SyncStatusIndicator`,
`SyncLogsCard`, `ExportDatabaseCard`, `IngestionSecretCard`,
`ModelManagementSection`) over the KEPT hooks; tokens + shell only.

### C — final axe on `/social` + `/settings/user`
Both gate routes in both themes; fix any violations via tokens/structure only
(no query changes).

## Gates (after EACH sub-batch)
First, once: `node scripts/rebuild-gate.mjs social-settings --capture` —
baseline MUST equal the current 15 failed / 10 files.
Then after EACH sub-batch: `node scripts/rebuild-gate.mjs social-settings
--axe`: tsc 0; lint 0 errors (2 pre-existing warnings OK); vitest — no new
failure vs `social-settings/baseline.txt`; axe 7 routes × modern/modern-dark =
14 runs, 0 violations.

## Deviations from plan (recorded here as they arise)

1. **Baseline is 9 failed / 6 files, not 15 / 10.** `rebuild-gate
   --capture` on this branch records 9 failed / 1982 passed across the
   6 files in `social-settings/baseline.txt` (pre-existing set shrank
   since this file was written). Gates evaluated vs the captured
   baseline: 0 new failures throughout.
2. **`/social` axe is blocked by the dev-only LogBox overlay (C5 does
   NOT clear on the current dev deploy).** `/social` is not one of the
   7 `rebuild-gate.mjs` gate routes; manual `axe-check.mjs /social`
   (modern + modern-dark) FAILs with `button-name` (critical) +
   `nested-interactive` (serious) on `#error-toast` — the dev-only Expo
   LogBox overlay (`NAVIGATION_ACCESSIBILITY_PLAN.md` §2.3: do not
   patch `node_modules`) surfacing the known stale
   `social/friendships:listFriends` backend error. Per this batch's
   spec (§8: no Convex backend change) the query was not touched. The
   app-owned error UI (inline `role="alert"` in `AddFriendCard` /
   `PendingRequestsCard`) is intact. Fix belongs to the backend/dev
   deployment, out of scope here.
3. **Settings shell already matched the rebuilt tabbed-screen pattern.**
   `SettingsScreen`'s `SwipeableTabs` root mirrors gated `HealthScreen`
   (not a gap vs `Screen`/`Header`, which only single screens use), so
   sub-batch B's delta is the general-tab desktop two-column
   (profile/theme/secret | export/sync-logs/sign-out) + a tokens/i18n
   audit (all cards token-only, both locales, sync internals and all 7
   hooks untouched).
