# Critical Findings — Architecture Audit Phase 2

Source: `[FLAG]` questions plus cross-domain questions (same table/mechanism in two docs) from section 6 of the six domain docs. Sorted: data loss/corruption first, then silent inconsistency, then cosmetic/boundary.

## Data loss / corruption risk

- **sync** — Pull overwrites local rows with no pending-queue check, clobbering unpushed edits including deletes ([sync](./sync.md)).
- **sync** — Pull cursor uses query time not `updatedAt`, permanently skipping undecryptable rows older than overlap ([sync](./sync.md)).
- **finance** — `deleteTransaction` cascade enqueues allocation deletes with raw local id, leaving orphaned server allocations ([finance](./finance.md)).
- **fitness** — `deleteRoutine` leaves logs/notes orphaned, inflating volume history on every device ([fitness](./fitness.md)).
- **fitness** — Calendar `(userId, dayKey)` has no unique constraint locally or on server, duplicating concurrent assigns ([fitness](./fitness.md)).
- **health** — Cross-device setup race creates duplicate same-type trackers, splitting events while readers take `trackers[0]` ([health](./health.md)).
- **health** — Ingestion `ensureTracker` wipes weight/calorie tracker `config` (`goalWeight`, `goalDaily`) on every external push ([health](./health.md)).
- **health** — Pre-push tracker update uses client UUID as `recordId` with no `insertIdMap` fallback, parking as `conflict` ([health](./health.md)).
- **fitness** — `reorderExercises` enqueues raw local id while server resolves Convex `_id`, rejecting synced reorders to `conflict` ([fitness](./fitness.md)).
- **social** — `listFriends` truncates past 100 per side and a single duplicate row throws, blanking the whole hub ([social](./social.md)).
- **social** — `removeFriend` leaves finance `share_grants` intact, so ex-friend keeps shared finance access ([social](./social.md)).
- **social** — Friend-request TTL unenforced: `expired` never written, stale pendings stay actionable and block opposite sends ([social](./social.md)).

## Silent inconsistency

- **sync** — `user_preferences` remaps only `activeBudgetId`; `wealthAllocationGoals` and `fundingSourcePreferences` keep stale client UUIDs cross-device ([sync](./sync.md)).
- **fitness** — `WorkoutsCard` day-filters client-side over capped list, silently hiding old days past 90 workouts ([fitness](./fitness.md)).
- **health** — `nextInjectionInDays` args inverted and source limited to today, showing 7 only on injection days ([health](./health.md)).
- **social** — `getUsersPublicProfiles` exposes `email` to any caller with no friendship check, unused by UI ([social](./social.md)).
- **fitness ↔ health** — Steps-goal writes live in fitness via health `trackerRepository` with duplicated normalization; health config change breaks fitness silently ([fitness](./fitness.md)).

## Boundary / resolved cross-domain (no active risk)

- **sync ↔ finance** — `finance_monthly_summaries` authority agreed as local-rebuild-wins in both docs ([sync](./sync.md)).
- **finance ↔ sync** — Same summaries mechanism confirmed from finance side, server-write-only push plus local rebuild ([finance](./finance.md)).
- **hogar ↔ finance** — Money side resolved to Finance categories/tags; Hogar owns only non-money entities ([hogar](./hogar.md)).
- **hogar ↔ social ↔ finance** — Future shared chores/pantry would mirror finance `via_grants`; no requirement yet, audit unblocked ([hogar](./hogar.md)).
- **health ↔ fitness** — `updatedAt` backfill gap matches fitness Q15 pattern; no rows missed, no action ([health](./health.md)).
