# Frontend redesign plan — decision document (Step 1)

Date: 2026-09-18. Branch: `docs/frontend-redesign-plan` (this doc only —
**no application code touched**). Status: **proposal awaiting Juan's
go-ahead (Step 2)**. Nothing below implements itself.

This is the rule-6 decision doc for the full frontend redesign. It
**synthesizes** the docs listed in §1 — nothing here was re-researched.
Where the inputs disagree, §5 says so explicitly and §7 turns the
disagreement into a pick for Juan. Open items the brief assigned to this
doc (finding #7, `isModern` fan-out, dialog/badge/card consolidation,
third-theme placeholder) are resolved in §5–§6 as **final proposals**;
Step 2 approval makes them final.

## 0. Hard scope boundary (restated, non-negotiable)

Frontend only. Untouched throughout: `convex/schema.ts`, all Convex
mutations/queries, the sync layer (`SyncProvider`, watermark logic), local
SQLite/Drizzle schema and migrations, and the public contract of every
`useX` hook (consumed as-is; a screen needing data a hook doesn't expose
stops and flags — no backend logic, no return-type reshaping without
raising it first). Dev only (`joyous-goldfinch-620`); prod never targeted,
not even read-only.

Out of scope by the same rule: the boundary-remediation options B1–B4
(`UI_DATA_BOUNDARY_AND_RESPONSIVE_PROPOSAL.md` §4). Two seams noted so
they are not lost: (a) B1a (move component-level repository calls into
hooks) would change hook surface — flagged per the scope rule, never done
silently inside a rendition batch; (b) the B1c architectural lint gate
(no `lib/repositories` imports from UI layers) overlaps the UI lint gate
in §6 — the UI gate ships in the shared-kit batch, the architectural gate
stays a separate proposal.

## 1. Inputs synthesized (read in full, not re-derived)

- `docs/architecture/FULL_UI_AUDIT_FINDINGS.md` (2026-09-16) — 29 findings,
  102 screenshots, 22 screens + 29 modals, cupcake-only walk.
- `docs/architecture/UI_DATA_BOUNDARY_AND_RESPONSIVE_PROPOSAL.md` — boundary
  audit (§2–§4) + per-view desktop/mobile renditions (§6–§7, option IDs
  DA/LA/XA/FA/GA/PA/EA).
- `docs/architecture/NAVIGATION_IA_FINDINGS.md` (2026-09-14) — nav map,
  W1–W4 options. Superseded on the orphan question: all six orphans were
  wired into chip bars (`44312537`); only the two log-only routes remain
  orphan by design (audit §3).
- `docs/architecture/UI_FRAMEWORK_OPTIONS.md` + `DATA_INVENTORY.md` —
  framework decision (NativeWind v5, settled) and dev-data shapes.
- `docs/architecture/FINANCE_NAV_EXPLORATION.md` + `docs/tasks/finance-nav-prototypes/`
  (branches `finance-nav-prototypes`, `fin-v1` — **not on master**) — Phase 0
  64-walk (both themes, both viewports), 7-point mobile-vs-web judgment
  (§3), Phase 1 constraints (§4), v1-brief/v2-brief/v3-brief.
- `docs/architecture/cross-cutting/theming.md` (reviewed 2026-09-16) and
  `cross-cutting/ui-components.md` — current token/kit state.
- `docs/architecture/DECISION_OPTIONS.md`, `docs/decisions/0004-ui-unification.md`,
  `docs/tasks/ui-unification/README.md`, `docs/tasks/critical-bugfixes-status.md`.

Working tree was clean on master before branching; no sibling agent session
active (only Juan's personal Chrome running; stale Playwright SingletonLock
left untouched per rule 8 — this session runs no browser).

## 2. Ground truth: what is already true on master

The redesign starts mid-flight, not from zero. These are verified facts
(read from source / git log on master), and the plan builds on them:

- **Token bridge complete (R2).** `theming.md` §3 items 1–6, 9, 10 are
  closed: health chart → tokens, bubble engine → per-theme `bubbleTokens`,
  YearGrid zebra → tokens, real `onPrimary` (cupcake `#FFFFFF`,
  `themes.ts:93`), full CSS-var bridge incl. `warning` (`ThemeProvider`
  `:85–117`, `global.css` `--color-warning`), shadows/overlays →
  `tokens.shadows`/`tokens.overlay`. Still open: item 7 (`inputBg` raw hex
  provenance, `themes.ts:76,113`) and item 8 (`isModern` fan-out, ~25 sites
  in 26 files — re-counted this session). Consequence: proposal §8.1
  ("token-driven rendering not possible") is **stale** — only the
  `isModern` maintenance risk and the `inputBg` provenance issue survive.
  Both are resolved in §6.
- **className migration advanced.** 107 files under
  `domains`/`shared`/`components` use `className` (vs 29 at framework-decision
  time). Six Reusables `views/` are two-theme-ready as-is (proposal §5).
- **Renditions already landed and green** (each with its own gate at merge
  time — no rework proposed for any of them, see D1):
  - Health: trends GA1/GA2 + goal-history 60/40 (`99723005`), dashboard
    DA1/DA2 (`85c5721e`), FA2 measurements/injection form + shared
    `FormSection` (`4a6a8717`, `c835aa24`), XA2 `InjectionCycleCard`
    (`775fd2a3`).
  - Workouts: plan-vs-actual GA2 (`40c34319`).
  - Finance: FA1/FA2 editor/filters/budget/loan/recurring forms
    (`6ea3f192`), XA2 `LoanDetail` + `TransactionsSheet` (`775fd2a3`),
    LA3 Recurrentes "Ver menos" toggle (`01675254`).
  - Shell: NativeWind vars on `<html>` + native `VariableContextProvider`
    (`cfdde90c`, `7cefdd20`), dev test-login badge (`86de5ebf`),
    FAB native-parity tests (`3bf366c7`).
- **Finding #6 resolved in code.** `app/finance/configuration.tsx` is a
  `Redirect` to `/finance/accounts` (verified live in the Phase 0 walk).
- **Finding #7 resolved in code.** Default budget auto-created from the
  implicit recurring plan (`useEnsureDefaultBudget`, merged `f3c7ce87`;
  `docs/architecture/finance.md` updated). Residue deliberately kept: the
  orphan `budgetId:null` rule renders as "fuera del presupuesto" (verified
  in fin-v1 walk) — honest labeling of real data, not a redesign item.
- **Day-strip web limitation accepted as-is** (brief decided; audit item
  18). No month picker, no selector, no further work.
- **Recurring ×7 / stores ×4 healed at the data layer** (seed-heal + sync
  tombstones, merged `26babcde`; Phase 0B confirms 2 recurring rows live).
  Render path is 1:1 per physical row — exploration §3.7 fragile-N rule
  applies: validate list IAs at N=2 **and** pile-up N.
- **Live test baseline is 15, filed baseline says 16.** fin-v1 measured 15
  failed / 1976 pre-edit (`v1-test-baseline.md`); the filed 16 is stale
  (HomeScreen rewrite 2026-09-17). Every domain batch captures its own live
  baseline before editing (D3).
- **Axe floor holds and is now dual-theme.** fin-v1: 34/34 PASS (14 v1
  states × 2 themes + floor routes × 2). The cupcake-only audit caveat is
  superseded for walked routes — the gate going forward is **both themes,
  every touched route** (`.opencode/skills/axe-a11y-check/SKILL.md`).

## 3. Live side branches (constraints on sequencing, not on design)

- **`fin-v1`** (off master + cherry-picked Phase 0 docs; unmerged,
  unpushed): v1 prototype COMPLETE — 5-peer shell, segmented Resumen
  (Resumen/Movimientos/Por-mes), hour-store drill-down with `?month=`,
  Resumen⇄Summary contradiction resolved by labeling
  (Registrado + Pendiente bridge → Efectivo), `?from=` pressed-state rule,
  73/73 marker-verified screenshots, 34/34 axe, test delta zero
  (`v1-README.md`). v2/v3 sessions pending (each own `fin-vN` branch).
- **`finance-nav-prototypes`**: Phase 0 exploration + briefs (3 commits,
  docs/screenshots only).
- Consequence: **Finance domain work is blocked on the finance-nav pick
  (D2).** The redesign does not re-derive Finance IA — it adopts the
  winner. Shared-kit, Home, Fitness, Health proceed independently.

## 4. Token architecture (final proposal)

Keep everything R2 built; change only what blocks a third theme.

- **Keep:** `ThemeColors` (33 required keys) + theme-independent
  `tokens.ts` (spacing, radius, type, shadows, overlay) + the full CSS-var
  bridge (`ThemeProvider` `vars()` → `<html>` on web,
  `VariableContextProvider` on native) + per-theme `bubbleTokens` palette +
  documented data-color carve-outs (`ColorPickerField` swatches,
  `pillarColors`, bubble/data series colors — stable across themes by
  design, never "gaps").
- **Change (one structural fix): theme-keyed component variants replace
  the `isModern` fan-out.** New `shared/ui/theme/variants.ts`: per
  `ThemeName` component chrome (border widths, radii, ornament flags,
  fonts). Components read `useTheme().variants.card` instead of
  `themeName === 'modern' ? A : B`. ~26 files, mechanical, pixels must not
  move in either theme (screenshot + axe gate). This is the single change
  that makes "Modern the default, light + dark" and a future theme
  structurally identical operations.
- **Third-theme placeholder (resolved — no stub code):** (a) `ThemeName`
  registry + dynamic `availableThemes` already support registration;
  (b) a documented "add-a-theme" contract (new tokens file + `ThemeColors`
  entry + `variants` entry + bubble palette; bridge keys flow automatically
  through `vars()`); (c) a compile-time coverage test — every `ThemeName`
  must provide full `ThemeColors` + `variants`, failing the build if
  incomplete. No "Victorian (reimagined)" skin is built now; adding one
  later is a new token set, zero component edits.
- **Close the two surviving `theming.md` items in the shared-kit batch:**
  `inputBg` provenance (reference `V.cream` / `M` token instead of raw
  hex) and the "Serene Pulse" label drift (D4: display "Modern" to match
  the `ThemeName` key — one line + i18n, both languages).
- **Enforcement (shared-kit batch):** eslint gate — no hex/`rgba` literals
  in `domains/` + `shared/ui` outside the data-color allowlist; extend the
  `Skeleton.test.tsx`-style source assertion to the variant layer
  (no `themeName ===` branches outside `variants.ts`).

## 5. Web vs mobile rendition rule (final proposal + one flagged deviation)

**The conflict, stated honestly.** The proposal (§6/§7) prescribes
viewport-split renditions (DA2/LA2/XA2/FA2/GA2 mobile summaries) — and
several are already landed and green (§2). The newer exploration (§3.4,
measured over 64 captures) and fin-v1 (73 captures, 34/34 axe) show the
mobile problem is **nav-chrome height (~40% of viewport on `/finance`)**,
not content density: every table fit at 390px, nothing clipped anywhere,
and v1 ships **no viewport-based content split** (chrome economy: 5 peers,
segmented secondaries, drill-downs, content parity).

**Resolution (D1): grandfather landed work, parity default going forward.**
Landed mobile summaries stay (no rework of green, axe-verified batches).
For unbuilt screens the default is **content parity + chrome economy**
(one rendition, one axe surface): fewer peers, segmented/fixed secondary
rows, drill-downs that gain context (`?month=`, `?from=`), collapsible
sections behind "Ver todo" — never viewport-hidden data. A mobile summary
rendition is allowed only with measured justification (a real overflow or
chrome-cost capture, approved case by case). §6 marks each screen
accordingly; every entry that deviates from proposal §6/§7 is tagged
**DEVIATION** with its reason.

Native (`native + mobile-web` per the brief): renditions use RN primitives
+ `className` (native-safe via the `VariableContextProvider` fix); audits
were web-only, so each domain batch adds native-parity vitest coverage on
touched primitives (FAB-test pattern) plus an Expo Go smoke pass. No
native Playwright — the harness is web-only.

## 6. Screen-by-screen rendition table

Legend — Status: **LANDED** (on master, keep) · **TO-BUILD** (redesign work)
· **VERIFY** (bounded audit fix assumed landed-or-checked in its batch).
"Rule" cites proposal §6/§7 IDs, exploration §3 judgments, or fin-v1
(`V1R` = `v1-README.md`). **DEVIATION** = deliberate departure from
proposal §6/§7.

| Route | Desktop 1280 | Mobile 390 | Rule / source | Status |
|---|---|---|---|---|
| `/` Home | Centered col max-w ~960: NET WORTH 4 StatCards/row + MES 4/row; ACTIVITY + QUICK ACTIONS 50/50 | Parity, reordered: populated MES first + "Abrir finanzas"; NET WORTH single line → drill-in; **DEVIATION:** no KPI hiding (proposal DA2 hid zero-cards; fragile-N: zeros are data, collapsing them hid seed-emptiness, not chrome) | DA1 + chrome reorder; exploration §3.4 | TO-BUILD (01) |
| `/finance` Resumen/Movimientos | 62/38: month nav + full Movimientos list left (3rd column gets real "Saldo" label — finding 24); hero 6-cell + burn bars rail right | Parity + chrome economy: SALDO + burn line + 3 latest rows + "Ver todo"; Movimientos filter chips + 10 rows + "Ver todo" | V1R (adopt winner IA); finding 24 VERIFY | TO-BUILD (02, blocked D2) |
| `/finance/budget` | 64/36: active view full-size left; SummaryBlock + funding summary + switcher rail right | Parity; year strip stays (fits — 64-walk proved tables fit); funding sheet full with warning line intact (finding 8: math unexplained without it) | V1R views; GA-parity per §3.4 | TO-BUILD (02) |
| `/finance/wealth` | 55/45: provisioning + totals + AHORROS left; INVERSIONES + groups right | **Empty-first:** first-entry CTA leads, zeros collapse behind "Ver todo" (wealth is 0/0/1/0 on dev — the empty journey IS the UX) | Exploration §3.5; DA2 | TO-BUILD (02) |
| `/finance/recurrentes` | Full-width: bar, provisioning, PREVISIÓN 13-col, totals, 2-col card list | Parity + LA3 entity rows (rule + ×N count) where data model allows — fragile-N rule (validate N=2 and N=14) | LA3 + §3.7 | TO-BUILD (02); LA3 toggle LANDED |
| `/finance/accounts` | 2-col card grid + totals row (Líquido/Crédito/Neto) | Parity: totals + full list (5 rows fit; no summary needed) | LA1 | TO-BUILD (02) |
| `/finance/categories`, `/finance/stores` | 2-col row grids | Parity: header + count + full short list; "+ Añadir" always visible | LA1 | TO-BUILD (02) |
| `/finance/summary` | Table full width; MonthCards 3-col grid | Por-mes tab or parity card list with Registrado + Pendiente bridge → Efectivo labeling (no two unexplained numbers side by side) | **V1R §3** (canonical-month-truth labeling) | TO-BUILD (02, per D2 winner) |
| `/finance/spending-by-hour-store` | 50/50 HourTable + StoreTable | Drill-down with `?month=` context (gains month scoping it lacks today); coverage lines kept (they're the caveat — finding 5) | **V1R §1–§3** | TO-BUILD (02, per D2 winner) |
| `/finance/loans/[id]` | 55/45 stats + chart/events (when data exists) | Parity summary + "Ver detalle completo" | XA2 LANDED (keep) + **EA2 not-found card + back action** (finding 9) | VERIFY + not-found TO-BUILD (02) |
| `/workouts` | Day strip full width; 60/40 gauge+day cards left, goal + empty-state right (finding 19 fix verified) | Parity: day strip stays (core interaction); gauge/goal condensed to lines | DA2-gauge LANDED-shape; day-strip accepted as-is | TO-BUILD (03) + findings 19/20 VERIFY |
| `/workouts/timeseries` | 2-col WorkoutCard grid | Most-recent card full + one-line older rows + "Ver todos" | LA2 LANDED-shape | VERIFY (03) |
| `/workouts/plan-vs-actual` | Year heatmap full width (empty months as `surface-container-low` rows — finding 21) + volume table | Current-month row + stats + top-5 volume + "Ver todo" | GA2/GA3 LANDED (`40c34319`) | LANDED; empty-month rows VERIFY (03) |
| `/health` dashboard | 55/45 weight+steps+calories left; measurements + Medicación + cycle right | Weight line + steps line + next injection + FAB; rest behind "Ver todo" | DA1/DA2 LANDED (`85c5721e`) | LANDED; findings 12 VERIFY (04) |
| `/health/trends` | 3 chart cards/row; measurements grid; injections table | Steps + weight charts full; calories one-line + "Ver todo"; 3 latest injections | GA1/GA2 LANDED (`99723005`) | LANDED; finding 13 VERIFY (04) |
| `/health/goal-history` | 60/40 chart + changes table | Parity (already compact) | GA1 LANDED (`99723005`) | LANDED (04) |
| `/hogar` | Centered `EmptyState` (PA1) | Identical (PA1 — no PA2 viewport-conditional tab; new IA rule without precedent) | PA1 | VERIFY (05; real domain later, out of scope) |
| `/social` | 50/50 friends list / add+pending | Add card compact + 3 latest + pending count → expand; error state: retry-only card (EA3) | EA3 | TO-BUILD (06; healthy-render first — stale-dev error in audit is superseded by fix `21417f2f`) |
| `/settings/user` | 50/50 sync+profile+theme+secret / export+logs+signout | Same order, single column; secret collapsed to •••• + reveal (finding 16 hardening); logs 3 latest + "Ver todo" | DA1-parity; `warning` token LANDED (R2) | TO-BUILD (06) |
| `/auth/signin` | Centered 400px card, identical both widths; dev button keeps its badge | Identical | EA2 LANDED (`86de5ebf`) | LANDED (06) |
| `/auth/signout`, `/oauth/callback` | Log-only routes, no rendition | — | — | No work |

Modal groups (proposal §7, all centered 560px cards / bottom sheets,
pinned header + internal scroll on desktop, near-full-screen cards on
mobile as today): FA2 sectioning LANDED for transaction editor, filters,
account/recurring/loan/budget-rule forms (`6ea3f192`) and health
measurements/injection (`4a6a8717`); XA2 compact cards LANDED for
TransactionsSheet, LoanDetail, InjectionCycleCard (`775fd2a3`). Remaining:
finding 25 placeholder wording, finding 26 empty-Guardar validation gate,
finding 27 filter-sheet affordances, finding 11 `common.empty` key,
finding 22 budget step-count — each VERIFY-and-fix inside its domain batch
(02/04), no new rendition work.

Still-open consolidation items (brief-assigned, resolved here as final
proposals — implement in the cited batch):

- **Dialogs → Sheet only.** Migrate `HealthActionPickerModal` (raw `Modal`
  + hand scrim) to `Sheet`; remove deprecated `Modal` barrel export.
  (00 shared-kit)
- **Badges → one Pill API** on `Badge`/`Chip` (dot/icon/label tones);
  migrate `SplitBadge`, `TransactionAttributeBadge`, `SharedBadge`,
  `FilterActiveBadge`. (02 Finance)
- **Cards → documented roles** (Card, DataCard, ThemedCard/Frame,
  ChartCard, StatCard); migrate raw-`TouchableOpacity` cards (Wealth,
  Accounts, Budget, Overview, Recurrentes, MonthlyFunding) to
  Card-as-pressable. (02 Finance)
- **Inputs → `Input` size variants** incl. 48px borderless amount style
  (absorbs `FinanceAmountField` needs); migrate `EntryEditModal` 8 raw
  inputs. (04 Health)
- **Typography → theme fonts everywhere**; migrate `DayCard`/`SetRow`
  hard-coded Georgia. (03 Fitness)

## 7. Build order + batch discipline (final proposal)

Order per the brief: **00 shared-kit → 01 Home → 02 Finance → 03 Fitness →
04 Health → 05 Hogar → 06 cross-cutting tail (social/settings/auth).**
Per-domain task files `docs/tasks/frontend-redesign/<domain>/NN-task.md`,
one small self-contained task at a time; `STATE.md` updated + committed
after every step (compact-survival); gates after every task — `tsc`, lint,
vitest **baseline-delta** (live baseline captured pre-edit, D3), axe
**0 violations both themes** on every touched route; independent-review
pass before the next domain. Same rhythm as Finance Phase B/C.

- **00 shared-kit** (unblocks all): variant layer + `isModern` migration,
  UI lint gate + source assertions, dialog consolidation, Pill API, Input
  variants, add-a-theme contract + coverage test, `inputBg` provenance,
  D4 label fix. No domain pixels move except through primitives (gate:
  dual-theme screenshot compare on floor routes).
- **01 Home** (independent of D2 — start here after 00).
- **02 Finance** (blocked on D2; deepest migration + most active
  workstream; carries badge/card migration + bounded findings
  2/4/5/8/9/10/11/22/24/25/27 + fragile-N validation).
- **03/04 Fitness/Health** (typography/Input migrations + findings
  12/13/19/20/26; landed summaries kept, verify-only).
- **05 Hogar** (PA1 verify; real domain later — explicitly out of scope).
- **06 tail** (social EA3, settings secret-collapsing, auth verify).

Performance invariants (no regressions, verified per batch): Finance
stale-while-revalidate + shared query runtime, near-instant Finance load,
no-remount tab persistence (`persistentTabs` keep-mounted semantics,
prewarm map, `FinanceScopeProvider`).

## 8. Decisions needed from Juan (Step 2 gate — no code until these land)

- **D1 — Mobile-content rule.** Pick: (a) proposed — grandfather landed
  summaries + parity-default for unbuilt screens, summaries only with
  measured justification; (b) W3 everywhere (uniform summaries, ~2×
  build/axe cost, rework of landed batches); (c) parity everywhere
  (revert landed summaries — contradicts verified green work, not
  advised). Proposal: (a).
- **D2 — Finance IA base.** Pick the finance-nav winner (v1 built; v2/v3
  pending) or declare current `/finance` the base. Blocks batch 02 only —
  00/01/03/04 proceed regardless.
- **D3 — Gates.** Confirm: live-baseline-per-batch (filed 16 restated to
  live 15 at batch start), axe both themes on touched routes, native-parity
  tests + Expo Go smoke per domain, independent review per domain.
- **D4 — Label drift.** Proposal: display "Modern" (match `modern` key).
- **D5 — Whole-plan go-ahead** → Step 3 task files under
  `docs/tasks/frontend-redesign/`.

## 9. Verification performed for this document

Read-only synthesis: every claim cites the doc + section or commit above.
Checked live on master this session — `git status` clean,
`app/finance/configuration.tsx` redirect,
`domains/finance/hooks/useEnsureDefaultBudget.ts` (+test),
`isModern` in 26 files, `className` in 107 files, branch states
(`fin-v1` v1-COMPLETE per its STATE + `v1-README.md`,
`finance-nav-prototypes` Phase-0-only, `FINANCE_NAV_EXPLORATION.md` not on
master), no sibling agent session, no Playwright run, no app-code change,
prod untouched. Single commit on `docs/frontend-redesign-plan`, unmerged,
unpushed.
