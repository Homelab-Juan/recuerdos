# Navigation Structure Map

Read-only audit. Built by driving the running Expo web target with Playwright on 2026-09-10, commit `51ca1d42`.

## Method & environment

- App served by `expo start --web` at `http://localhost:8081`, authenticated session (Google OAuth) against dev Convex, Phase C data present.
- On web there is **no local persistence yet**: every full reload re-downloads data from Convex (several seconds). All evidence below was taken without reloads unless explicitly noted.
- URL column = `location.pathname` observed in the address bar while driving the real UI.
- `[URL]` = changing the control changes the pathname. `[state]` = control changes only client state; pathname unchanged.
- Screens are `app/` file routes rendered inside a single expo-router `Stack` (`components/layout/AppShell.tsx`), with a hand-rolled bottom `GlobalTabBar` and header.

## Real navigation tree

```mermaid
graph TD
  Root["/ — Inicio"]:::url
  Finance["/finance — Resumen"]:::url
  FBudget["/finance/budget — Presupuesto"]:::url
  FWealth["/finance/wealth — Patrimonio"]:::url
  FRec["/finance/recurrentes — Recurrentes"]:::url
  FConfig["/finance/configuration — Cuentas"]:::url
  FAccounts["/finance/accounts"]:::url
  FCat["/finance/categories"]:::broken
  FStores["/finance/stores"]:::url
  FLoan["/finance/loans/[id]"]:::url
  Workouts["/workouts — Entreno"]:::url
  Health["/health — Salud"]:::url
  Hogar["/hogar — Próximamente"]:::url
  Social["/social"]:::broken
  Settings["/settings/user — General"]:::url

  Root -->|bottom tab| Finance
  Root -->|bottom tab| Workouts
  Root -->|bottom tab| Health
  Root -->|bottom tab| Hogar
  Root -->|header 👥| Social
  Root -->|header avatar| Settings

  Finance -->|chip| FBudget
  Finance -->|chip| FWealth
  Finance -->|chip| FRec
  Finance -->|chip| FConfig
  Finance -.->|state tab| FMov["Movimientos — no URL"]:::state
  Finance -.->|push| FAccounts
  FBudget -.->|state tab| FBConfig["Configuración — no URL"]:::state
  FBudget -.->|state view mode| FView["Vista burbujas / Vista lista / Planificación / Fondos por cuenta — no URL"]:::state
  FWealth -.->|state tab| FWConfig["Configuración — no URL"]:::state
  FRec -.->|state toggle| FPrev["Previsión anual / Cuadrícula anual de recurrentes — no URL"]:::state
  FRec -->|button| FCat
  FRec -->|button| FStores
  FRec -->|loan row push| FLoan
  FRec -->|"Ver préstamos" card action| FRec

  Workouts -.->|state tab| WRoutines["Rutinas — no URL"]:::state
  Health -.->|state tab| HHistory["Historial — no URL"]:::state
  Health -.->|state tab| HConfig["Configuración — no URL"]:::state
  Settings -.->|state tab| SAI["Modelos de IA — no URL"]:::state

  classDef url fill:#d4f7d4
  classDef state fill:#fff3cd
  classDef broken fill:#f8d7da
```

## URL vs client state, per level

| Level | Control | Behavior | Evidence |
| --- | --- | --- | --- |
| Bottom tabs | Inicio / Finanzas / Entreno / Salud / Hogar | `[URL]` `/`, `/finance`, `/workouts`, `/health`, `/hogar` | Pathname changes on click; `router.navigate` in `GlobalTabBar.tsx:24` |
| Header | 👥 social | `[URL]` `/social` | Pathname changes; header hides bottom bar on `/social` |
| Header | avatar (unlabeled 48×40 div) | `[URL]` `/settings/user` | Pathname changes; bottom bar hidden on settings |
| Finance chips | Resumen, Presupuesto, Patrimonio, Recurrentes, Cuentas | `[URL]` `/finance`, `/finance/budget`, `/finance/wealth`, `/finance/recurrentes`, `/finance/configuration` | Pathname changes on each |
| Finance secondary | Accounts (`Ver cuentas` on Resumen TOTAL card), Categories/Tiendas buttons (Recurrentes, Budget), loan rows | `[URL]` `/finance/accounts`, `/finance/categories`, `/finance/stores`, `/finance/loans/<id>` | Clicking each changed pathname |
| Finance root | Resumen ⇄ Movimientos tablist | `[state]` | Pathname stays `/finance` |
| Finance budget | Presupuesto ⇄ Configuración tablist | `[state]` | Pathname stays `/finance/budget` |
| Finance budget | Vista burbujas / Vista lista / Planificación / Fondos por cuenta | `[state]` | `useBudgetViewMode` = `useState` + storage (`hooks/useBudgetViewMode.ts:32-44`); no URL |
| Finance wealth | Resumen ⇄ Configuración tablist | `[state]` | Pathname stays `/finance/wealth` |
| Finance recurrentes | Previsión anual, Cuadrícula anual de recurrentes | `[state]` | Click left pathname `/finance/recurrentes`; modal/filter state |
| Workouts | Entreno ⇄ Rutinas tablist | `[state]` | Pathname stays `/workouts` |
| Health | Resumen / Historial / Configuración tablist | `[state]` | Pathname stays `/health`; pager `scrollLeft` 0→948 on Historial |
| Settings | General / Modelos de IA tablist | `[state]` | Pathname stays `/settings/user` |
| Transactions | Personal/Todo, Todos/Gastos/Ingresos/Transferencias/Filtros filter pills | `[state]`, not even exposed as buttons | Rendered as generic `div` `cursor:pointer` in the accessibility tree |
| Hogar | none | static `Próximamente` placeholder | `/hogar` text only |

## Back / forward / reload behavior

| Scenario | Observed |
| --- | --- |
| In-app tab/chip navigation | Uses **history replace**, not push. `/` → Finanzas → Presupuesto → browser Back left to `/` (not `/finance`). From `/finance/recurrentes` → Tiendas → Back landed on `/finance/accounts`, the entry before the one Tiendas replaced. |
| Push navigations | `Ver cuentas` (`router.push('/finance/accounts')`) and loan rows (`router.push('/finance/loans/<id>')`) do add an entry: Back from `/finance/accounts` returned to `/finance`. |
| State-only tab switch | Adds no history entry. On `/health`, switch to Historial then browser Back → `/workouts` (previous URL route), losing the selected tab. |
| Forward | Re-renders the URL route, but any state-only tab resets to the first tab. |
| Reload on a state-only tab | `/health` with Historial selected (`scrollLeft=948`) reloaded to `/health` with `scrollLeft=0` (Resumen). Tab state is not deep-linkable and not restored. |
| Deep links (direct URL load) | All finance routes above render on fresh load (verified by direct `goto`): `/finance`, `/finance/budget`, `/finance/wealth`, `/finance/recurrentes`, `/finance/configuration`, `/finance/accounts`, `/finance/stores`, `/finance/loans/<id>`; `/health` verified by reload. `/finance/categories` crashes (below). |

## Corrections / confirmations vs N4 ("deep-linkable nested routes for swipe-tab domains")

- **Confirmed**: Health, Workouts and Settings sub-tabs are swipe-tab-style local state with no URL, no history entry, and no restoration on reload. `aria-selected` is `null` on all of them, so the selected tab is not exposed to assistive tech either.
- **Corrected / sharpened**: Finance is URL-driven only at the **chip** level. Its inner tablists (Resumen/Movimientos, Presupuesto/Configuración, Resumen/Configuración) and its view-mode switchers are state-only, exactly like the swipe-tab domains.
- **New**: Finance chip/bottom-tab navigation uses **replace** semantics, so Back does not walk the tab chain; `push` is used inconsistently for secondary screens.
- **New**: `/finance/categories` crashed the app with React "Maximum update depth exceeded" when entered client-side (blank page afterward). The exact trigger still needs isolation.
- **New**: `/social` currently renders an error screen: `[CONVEX Q(social/friendships:listFriends)] … ran multiple paginated queries`.
- **New**: The header settings entry, transaction filter pills, loan rows and recurring items are pointer-only surfaces with no `role`/accessible name (also logged in the accessibility audits).

## Verification notes

- Every pathname above was read from the browser during the walk; no navigation values were copied from source alone. Where source is cited it is only to explain observed behavior.
- MCP browser reused an authenticated profile; no app code, routes, or screens were modified.
