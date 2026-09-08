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

1. `tabs.home` vs `tabs.hogar` label collision: `i18n/es.ts` has `tabs.home: "Hogar"` AND `tabs.hogar: "Hogar"` (both render "Hogar" in Spanish; in English they differ: "Home" vs "Household"). The archived review says `tabs.home` was deliberately left intact. Does anything still render `tabs.home`, and if so, do users see two identically-labelled destinations? Should `tabs.home` be removed or is something still coupled to it?
2. Which future plan is canonical? `old/tasks/ROADMAP.md` sketches Hogar → Mascotas (vet/grooming expenses) → Quehaceres (chores checklist) → Despensa (pantry with unit costs, "biggest lift"), plus Wishlist/Extras inside the Hogar tab; `old/tasks/finance-excel-parity-plan.md` says pets/wishlist are out of scope and representable via Finance categories/tags; `old/tasks/finance-life-sphere-cost-centers.md` says keep Pets/Hogar integration at Finance tag/category level without coupling Hogar screens into Finance. These live under `old/` (archived), so no current `docs/` note records the decision — when the domain is built, where does its money side live (Finance category vs Hogar-owned tables)?
3. The empty-state copy promises "Mascotas, Quehaceres, Despensa" — is that an approved scope commitment or placeholder marketing? No schema, sync, or design note backs any of the three yet.
4. Bootstrapping checklist for the first real feature: adding hogar tables will require touching `lib/db/schema`, a new `lib/repositories/hogar/`, `TABLE_MAP` + `sync_id_map` handling, `convex/sync/strategies.ts` scoping, `applyChanges.ts` branches, `hasLocalData` probes, and possibly `useSyncStatus` — none of which reference hogar today. Is there a canonical "new domain" checklist, or will the first implementer rediscover this list?
5. `domains/home` contains zero hogar references — the home dashboard aggregates finance/health/workouts only, so Hogar is reachable solely via its tab. Intentional (nothing to aggregate yet) or will home need a hogar slot when the domain lands?
6. No `social.md` exists yet, so any future hogar↔social sharing question (e.g. shared chores/pantry with grantees, mirroring finance's `via_grants` pattern) cannot be cross-checked — flagged here so the later social audit picks it up.
7. Doc-layout mismatch (not code, carried from sync/finance/fitness/health audits): the kickoff file references `docs/architecture/_TEMPLATE.md` and `docs/architecture/OVERVIEW.md`, but the repo holds `docs/_TEMPLATE.md` and `docs/OVERVIEW.md` — and `docs/OVERVIEW.md` already links `./hogar.md` and `./social.md` as if documented, paths that only resolve inside `docs/architecture/`. The `OVERVIEW.md` link update was skipped per the task's tighter scope (only `docs/architecture/` + checklist). Canonical layout still needs a decision.
