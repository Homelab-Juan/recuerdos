---
domain: hogar
status: draft
last_reviewed: 2026-09-08
owner: juan
related: []
---

# Hogar

## 1. What it does (3-5 line summary)

Hogar is the app's planned household tab (pets, chores, pantry), but today it is only a placeholder destination behind the fifth bottom-tab. Tapping the Hogar tab renders a static empty-state screen ("Próximamente: Mascotas, Quehaceres, Despensa" / "Coming soon: Pets, Chores, Pantry") with no lists, no forms, no data, and no persistence. It exists so the 5-tab navigation has a real route to point at until the domain is built.

## 2. Module map

| Path | Responsibility |
|---|---|
| `domains/hogar/HogarScreen.tsx` | The entire domain UI: `Screen` + `EmptyState` with `t('hogar.empty_title')` / `t('hogar.empty_description')`; no state, no hooks, no repository calls, no `domains/*` imports. |
| `app/hogar/index.tsx` | Thin route entry: renders `HogarScreen`. |
| `app/hogar/_layout.tsx` | Route shell: `ProtectedRoute` + `RouteErrorBoundary` (labelled with `t('hogar.title')`) + `Slot`; same pattern as `app/social/_layout.tsx`. |
| `components/layout/globalTabItems.ts` | Registers the tab: `{ href: '/hogar', labelKey: 'tabs.hogar', icon: DoorOpen }` in `GLOBAL_TAB_ITEMS`. |
| `components/layout/AppShell.tsx` | Registers `<Stack.Screen name="hogar" />` in the root stack. |
| `i18n/es.ts` + `i18n/en.ts` | `tabs.hogar` ("Hogar" / "Household") and `hogar.title` / `hogar.empty_title` / `hogar.empty_description` strings. |
| `components/layout/GlobalTabBar.test.ts` | Test asserting the tab source contains `href: '/hogar'`. |

What is deliberately absent: no `domains/hogar/hooks/`, `components/`, `types/`, or `utils/`; no `lib/db/schema/` table; no `lib/repositories/` directory; no `convex/` module; no `TABLE_MAP` / sync-strategy entries; no `hasLocalData` probe; no readers or writers of any other domain.

## 3. Data flow

```mermaid
flowchart LR
    Tab[GlobalTabBar /hogar] --> Route[app/hogar/index.tsx]
    Route --> Screen[HogarScreen]
    Screen -->|t hogar.empty_title + empty_description| UI[EmptyState]
    i18n[i18n es/en] --> Screen
    Auth[ProtectedRoute] -->|gates| Route
```

Explain the diagram: there is no data flow in the persistence sense — nothing writes first because nothing writes at all. The tab press mounts the route shell (auth-gated like every primary route), the route renders `HogarScreen`, and the screen renders a static `EmptyState` fed only by i18n strings. No SQLite read, no `enqueueWrite`, no `SyncEngine` involvement, no Convex call, no sync trigger, and therefore no conflict behavior. The screen does not subscribe to `useWriteCount` or `queryRuntime`, so no sync or cross-device event can ever re-render it.

## 4. Dependencies

- **Depends on:** app shell only (`ProtectedRoute` auth gate, `RouteErrorBoundary`, `Screen` + `EmptyState` themed primitives, `GLOBAL_TAB_ITEMS` tab registration, `AppShell` stack entry, `i18n` strings). No dependency on any feature domain.
- **Depended on by:** nothing. Verified: zero imports of `domains/hogar` outside `app/hogar/index.tsx`; zero `hogar` references in `lib/db`, `lib/sync`, `convex/sync`, `domains/home`, and `domains/social`; `hasLocalData` probes no hogar table; no other domain doc reports consuming hogar. (No `[text](./other.md)` links: there is no code relationship to link — `[sync](./sync.md)` is a future integration, not a current dependency.)
- **External dependencies:** none. No backend endpoint, no third-party library, no on-device API.

## 5. Actual state

- **Done and stable:** tab destination exists and is reachable: auth-gated layout, error boundary, thin route, static empty-state screen with both-locale strings (`DoorOpen` icon, distinct `tabs.hogar` key, `tabs.home` left intact), covered by the tab-bar href test. Per the archived review (`old/archive/reviews/global-navigation-redesign-review.md`), the shell was intentionally minimal — "no feature content beyond empty-state shell".
- **Half-done / known tech debt:** the whole domain is a placeholder; every future feature (pets, chores, pantry, wishlist) starts from zero — schema, repositories, sync `TABLE_MAP` + strategies, `hasLocalData` probe, `useSyncStatus` coverage, hooks, and screens all remain to be designed.
- **Ghost code (exists but unused, or unclear if used):** none inside the domain — all three files are live on the `/hogar` path. Adjacent legacy: `tabs.home` still carries the value "Hogar" (es) / "Home" (en) even though the Home tab now uses `tabs.nav_home` (see open question 1).

## 6. Open questions / things that don't add up

[RESOLVED] 1. `tabs.home` vs `tabs.hogar` label collision: `i18n/es.ts` has `tabs.home: "Hogar"` AND `tabs.hogar: "Hogar"` (both render "Hogar" in Spanish; in English they differ: "Home" vs "Household"). The archived review says `tabs.home` was deliberately left intact. Does anything still render `tabs.home`, and if so, do users see two identically-labelled destinations? Should `tabs.home` be removed or is something still coupled to it? — No code renders `tabs.home`: the only tab registration is `components/layout/globalTabItems.ts:10` (`tabs.nav_home`) and `:14` (`tabs.hogar`), a `t('tabs.*')` grep finds only health/workouts/routines renderers, and `components/layout/AppShell.tsx` no longer mounts the generic `components/ui/Sidebar.tsx` (unwired-not-deleted per `old/archive/reviews/global-navigation-redesign-review.md:20`), so users never see two "Hogar" labels. The duplication is intentional legacy (`i18n/es.ts:94` predates the redesign per blame `b421ca8b4`; `nav_home`/`hogar` added in `dfc36c42` with cleanup deferred per review `:176`), so `tabs.home` is a dead key safe to deprecate alongside the Sidebar deletion.
[RESOLVED] 2. Which future plan is canonical? `old/tasks/ROADMAP.md` sketches Hogar → Mascotas (vet/grooming expenses) → Quehaceres (chores checklist) → Despensa (pantry with unit costs, "biggest lift"), plus Wishlist/Extras inside the Hogar tab; `old/tasks/finance-excel-parity-plan.md` says pets/wishlist are out of scope and representable via Finance categories/tags; `old/tasks/finance-life-sphere-cost-centers.md` says keep Pets/Hogar integration at Finance tag/category level without coupling Hogar screens into Finance. These live under `old/` (archived), so no current `docs/` note records the decision — when the domain is built, where does its money side live (Finance category vs Hogar-owned tables)? — The three plans are consistent, not contradictory: `old/tasks/ROADMAP.md:65-67` says Mascotas reuses Finance category/store/transaction linkage plus one lightweight pet-attribution entity (explicitly "NOT a new domain schema"), `old/tasks/finance-excel-parity-plan.md:34-37` scopes Pets/Wishlist out of the Finance-parity slices only (household spending still uses the existing Hogar category), and `old/tasks/finance-life-sphere-cost-centers.md:41-42` keeps Pets/Hogar as a Finance category/tag without coupling Hogar screens into Finance — i.e. money lives in Finance, Hogar owns only non-money entities (pet attribution, chores, pantry, wishlist). The only true gap is that no current `docs/` note promotes this archived consensus, so the first Hogar build should record it then.
[RESOLVED] 3. The empty-state copy promises "Mascotas, Quehaceres, Despensa" — is that an approved scope commitment or placeholder marketing? No schema, sync, or design note backs any of the three yet. — It is spec placeholder copy, not a scope commitment: `old/tasks/global-navigation-redesign.md:100-103` prescribes exactly that "e.g." EmptyState copy for the minimal shell, and `old/tasks/ROADMAP.md:65-90` lists Mascotas/Quehaceres/Despensa as unspeced future items. Confirmed backing-free: `domains/hogar/HogarScreen.tsx:10` renders only `t('hogar.empty_title'/'empty_description')` (`i18n/es.ts:106-107`) with zero hogar references in `lib/db`, `lib/sync`, or `convex/sync`.
[RESOLVED] 4. Bootstrapping checklist for the first real feature: adding hogar tables will require touching `lib/db/schema`, a new `lib/repositories/hogar/`, `TABLE_MAP` + `sync_id_map` handling, `convex/sync/strategies.ts` scoping, `applyChanges.ts` branches, `hasLocalData` probes, and possibly `useSyncStatus` — none of which reference hogar today. Is there a canonical "new domain" checklist, or will the first implementer rediscover this list? — No canonical "new domain" checklist exists in `docs/` (grep for new-domain/checklist finds only the unrelated kickoff checkbox), so the first implementer would rediscover the list. The listed touch points check out: `lib/db/localDataReadiness.ts:35-65` probes only finance/fitness/health tables, greps confirm zero hogar references in `lib/db`, `lib/sync/tableMap.ts`, `convex/sync/strategies.ts` and `convex/sync/applyChanges.ts`, and `domains/settings/hooks/useSyncStatus.ts:26` polls queue/meta generically with no per-domain branch needed.
[RESOLVED] 5. `domains/home` contains zero hogar references — the home dashboard aggregates finance/health/workouts only, so Hogar is reachable solely via its tab. Intentional (nothing to aggregate yet) or will home need a hogar slot when the domain lands? — Intentional today: grep finds zero hogar references in `domains/home`, and `domains/home/hooks/useHomeData.ts:31-37` subscribes only to `finance_*`/`health_*`/`fitness_*` tables composing `dashboardRepository` + `useActivityOverview`, so there is simply nothing hogar to aggregate yet. Whether home needs a hogar slot is a build-time product call when the domain lands, not a current inconsistency.
[RESOLVED] 6. No `social.md` exists yet, so any future hogar↔social sharing question (e.g. shared chores/pantry with grantees, mirroring finance's `via_grants` pattern) cannot be cross-checked — flagged here so the later social audit picks it up. — Stale premise: `docs/architecture/social.md` now exists (same audit batch, `last_reviewed: 2026-09-08`) and cross-checking is possible — `docs/architecture/social.md:77` confirms no hogar imports, and `:36-39` documents the finance `share_grants` TABLE_MAP + `owner_or_grantee` + `applyChanges` pattern to mirror if shared chores/pantry ever needs grantees. Remaining work is product design (no shared-chores requirement exists), not a blocked audit.
[RESOLVED] 7. Doc-layout mismatch (not code, carried from sync/finance/fitness/health audits): the kickoff file references `docs/architecture/_TEMPLATE.md` and `docs/architecture/OVERVIEW.md`, but the repo holds `docs/_TEMPLATE.md` and `docs/OVERVIEW.md` — and `docs/OVERVIEW.md` already links `./hogar.md` and `./social.md` as if documented, paths that only resolve inside `docs/architecture/`. The `OVERVIEW.md` link update was skipped per the task's tighter scope (only `docs/architecture/` + checklist). Canonical layout still needs a decision. — Stale copy-paste from the earlier audits: `docs/tasks/audit-architecture-kickoff.md:5,20,25` now correctly references `docs/_TEMPLATE.md`, `docs/OVERVIEW.md`, and `docs/architecture/<domain>.md`, `docs/OVERVIEW.md:12-17` links `./architecture/*.md` which resolve correctly from `docs/`, and `docs/architecture/` holds all six domain docs. The quoted mismatch matches the older state preserved in `docs/architecture/sync.md:85` and was resolved by the audit-completion commits, so no layout decision remains open for hogar.

## 7. Features

- Open Hogar tab and view coming-soon placeholder for Pets/Chores/Pantry — implemented by `domains/hogar/HogarScreen.tsx` (`EmptyState` via `app/hogar/index.tsx`).
