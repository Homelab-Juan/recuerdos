# finance-excel-parity-plan — Master Plan for Excel Budget Feature Parity

```yaml
workstream: wealth
complexity: high
design: done
build: not-started
review: pending
verification: pending
next: execute implementation slices (finance-sinking-funds-annual-provisions, finance-actuarial-emergency-runway, finance-weekly-installment-agenda, finance-life-sphere-cost-centers)
auto-continue: no
```

## 1. Executive Summary & Objective

`🙊 Presupuesto.xlsx` is the source specification for a household cash-flow
practice that is richer than the current transaction/budget screens: it plans
annual provisions, models emergency liquidity, lays out irregular instalments
on a calendar, and assigns money to accounts and life spheres. The objective is
feature parity of the *capabilities and decisions* represented by the workbook,
not a pixel-for-pixel spreadsheet clone. Recuerdos remains SQLite-first: every
screen renders from local repositories, every write is local and sync is a
transport/cloud replica.

Parity means that a user can enter the same facts, inspect the same monthly and
annual totals, understand the same account funding and upcoming obligations,
and reproduce the same calculations with auditable line items. Existing
transactions, recurring rules, budgets, goals, accounts, loans, categories and
sharing remain canonical; new projections must not silently create bank
transactions.

Two explicit scope constraints apply throughout this plan:

1. **Pets/Wishlist in Hogar are out of scope.** The workbook's pet schedule and
   `Extras` wishlist are documented for traceability, but are not implemented as
   Finance parity features in these slices. Normal household spending can still
   use the existing Hogar category.
2. **Deferred Multi-cycle payroll Sobra/Queda is out of scope.** The rolling
   `Mes actual` surplus/carry-forward across pay cycles is an architectural
   investigation only; no multi-cycle payroll engine or automatic carry-forward
   is delivered by this plan.

3. **Housing is dynamic and property-based.** `Cuenca` and `San Miguel` are
   separate workbook blocks and must remain separate app entities with their
   own accounts, bills, and profiles. Users may add, rename, edit, and archive
   any number of properties (`residence`, `rental`, `investment`, or `other`);
   Finance must not implement a single hardcoded `Vivienda` cost center.

## 2. Excel Capability Inventory

The workbook has seven visible sheets. Blank rows below the populated regions
are entry capacity, not additional business rules. Formula cells are retained
below as mechanics, with Excel's 1-based coordinates to make parity fixtures
unambiguous.

### 2.1 `Mes actual`

This is a manually staged rolling cash plan for five pay periods: `Ago-Sep`
(rows 1–8), `Sep-Oct` (11–21), `Oct-Nov` (23–31), `Nov-Dic` (33–41), and
`Dic-Ene` (43–51). Each block has income, then allocations to Revolut, Crédito
and Sabadell, and a residual `Queda`.

* Columns A–B are label and block total; C–G (sometimes through L) are named
  envelopes. Income rows 2, 12, 24, 34 and 44 sum the preceding surplus plus
  salary and other income (`SUM(C:G)`).
* Revolut rows 4, 18, 28, 38, 48 sum household allocations: Alquiler Bel,
  Luz Belorado, Wifi, Cuenca Comunidad and Ahorros. Sabadell rows 7, 20, 30,
  40, 50 sum Hipoteca, Coche, Dientes, Ikea, Gym and occasional Seguro /
  impuestos. Crédito rows 5, 14, 26, 36, 46 sum irregular purchases such as
  Audífonos, Medicube, Perruquero, Vida and Gasolina.
* `Queda` is `income - (Revolut + Crédito + Sabadell)` at B8, B21, B31, B41 and
  B51. The next block's `Sobra` is the previous `Queda` (C12, C24, C34, C44).
* D4 and D18 demonstrate inline arithmetic (`100-0.13`). The right-hand
  scratchpad calculates four annual savings entries (I51 = G48+G38+G28+G18),
  a two-period amount (J51 = 1760.96*2), combined savings (I52), an annual
  spending reserve (I53 = 3000), emergency reserve (I54 = I52-I53), a gift
  (I55 = 1200), and remaining emergency money (I56 = I54-I55), with J52:J55
  serving as dates/labels.

The app equivalent must represent blocks as dated planning periods and preserve
the distinction between projected allocations, actual transactions and an
unresolved surplus. It must not implement automatic multi-cycle payroll
carry-forward (see scope constraint).

### 2.2 `Ahorros 💶`

Rows 1–16 are an annual-provisions ledger. A row is a sinking-fund concept,
columns B–M are January–December contributions or known payment months, N is
`SUM(B:M)`, and O is the monthly provision `N/12`. Current concepts are Revisión
coche (H3 300), Impuesto coche (E4 25), Seguro coche (H5 550), Agua Belorado
(I6 122), Ibi Cuenca (H7 126.82 and K7 73.97), Agua Cuenca (E8/K8 80), Basura
Cuenca (H9 75), Seguro Cuenca (L10 200), Seguro Juan (quarterly C/F/I/L 30),
Gatos (F12 400), Perros (H13 300), and Comida peques (D/J 200). Row 15 totals
each populated month and N/O (N15 2,852.79; O15 237.7325); N16 contains a
rounded target of 3,000.

Rows 18–23 begin the emergency-savings and investment sections (the supplied
sheet has headings but no populated emergency contribution rows). The mechanic
is therefore a planned reserve with actual funding to be added separately, not
a bank balance inferred from the plan.

### 2.3 `⚖️ 2026`

This is a 12-month budget grid, A:P, with Description, Frequency, Account,
January–December and Annual. Group rows aggregate child rows:

* Row 2 `Gastos` sums Cuenca (row 6), San Miguel (14), Coche (19), Peques
  (25), Nosotros (30), plus Ahorro (33) from August onward. Row 3 `Ingreso`
  sums Sueldo (4) and Alquiler (5). Annual totals are P2=20,019.08 and
  P3=42,171.90.
* Cuenca rows 7–13 include monthly Hipoteca 210.92, Comunidad 44.13, and
  quarterly Seg. vida (27.56), IBI, Agua/des, Basuras and Seg. casa. San Miguel
  rows 15–18 include monthly rent 500, Wifi 31, variable Luz, and annual
  Agua/des. Group totals are formula sums by month and P.
* Coche rows 20–24 include monthly loan 232.11 and gasoline 40, plus annual
  Seguro, Impuesto and Revisión. Peques rows 26–29 include Comida, Arena,
  Veterinario and Seguro. These are inventoried only; Pets/Wishlist are out of
  scope for implementation. Nosotros rows 31–32 are monthly Comida 350 and
  Hogar 50. Row 33 adds savings of 500 in October–December.
* Cuenca and San Miguel are explicit, separate property blocks in the workbook,
  not one static Housing/Vivienda label. The app must preserve each property's
  distinct accounts, bills, and financial profile and support future properties.
  Row 34 is an account cash-out view for Revolut, summing annual irregular
  obligations (D22+D14+D12+D11+D10+D8, plus D33 where applicable). This is an
  account funding projection, not a second expense.

The data flow is leaf fact → life-sphere group → monthly total → annual total;
frequency is explanatory metadata while explicit monthly values win.

### 2.4 `⚖️ 2027`

The same A:P grid is a forward scenario with fewer groups: `Gastos` (row 2),
`Ingreso`/Sueldo (rows 3–4), San Miguel (row 5), Coche (15), Peques (21), and
Nosotros (25). 2027 assumes salary 3,200 monthly; San Miguel has rent 500,
Wifi 31 and seasonal Luz (90–150), annual insurance/property/water charges;
Coche has loan 232.11, gasoline 25 and annual charges; Peques has scheduled
food, litter and veterinary costs; Nosotros has food 350 and Hogar 50 monthly.
Rows 28–29 calculate total annual (`P25+P21+P15+P5` = 17,618.16) and basic
monthly (`.../12` = 1,468.18). Rows 30–43 are calculators for four/five/six
months of emergency reserves, annual costs, and combined emergency + annual
targets. Rows 44–46 compare income 3,200, monthly spending 1,400 and annual
saving 250, yielding 1,550 remaining.

### 2.5 `Prestamos ⏳`

This is a weekly agenda, not a loan ledger. B:H are Monday–Sunday day columns,
with month labels in A (August through December). Cells contain dates and
human-readable obligations: veterinary bills, Crédito 1838.25, Dientes 137.50,
Perruquero, and PayPal/Klarna instalments (legend J1–J2: `pp = paypal`,
`Kl = Klarna`). Formula totals in A7, A15, A23 and A33 sum the obligations
visible in each weekly section (613.34, 520.74, 326.71 and 256.71).

The important mechanic is date placement plus a weekly due-total, including
cross-month weeks. It is not an amortisation schedule and does not know loan
principal, interest or completion unless separately linked.

### 2.6 `Peques 🐾`

This sheet has three independent lists: veterinary appointments/costs (A:D),
grooming (F:H), and basics (J:K). D2, H2 and K2 total each list (1,022; 348;
500); L2 combines them (1,870). Rows 3–10 contain dated dog/cat veterinary
items, rows 3–9 dated grooming and responsible person, and rows 3–10 food and
litter. Rows 15–27 are a reference checklist of required vaccinations and
parasite treatments. This is exhaustive source inventory and an explicit
out-of-scope boundary, not a proposal to add a Pets domain to Finance.

### 2.7 `Extras`

Rows 1–3 are a wishlist/purchase comparison: quantity A, item B, unit/extended
price C, shipping D, link E, and allocation columns H:K (`Yo`, `Juan`,
`Peques`, `Casa`). C2=`23.95*A2` (two ceramic drinkers = 47.90) and
C3=`22.99*A3` (five underwear = 114.95). The sheet is deliberately excluded
from the parity build as Wishlist in Hogar; a future product decision may
choose a separate shopping feature.

## 3. Current App Capability Inventory

### Live screens and routes

* `/finance` (`OverviewScreen`) presents monthly overview, totals, account
  balances, recent transactions and scope selection. The route wrapper is
  currently intentionally empty; `FinanceShell` supplies the screen.
* `/finance/budget` (`BudgetScreen`) supports active budget selection, year/month
  views, hierarchical pillars/categories, planned amounts, actuals and rules.
* `/finance/wealth` (`WealthScreen`) presents savings goals, allocations and
  progress, including goal-linked recurring contributions.
* `/finance/recurrentes` (`RecurrentesScreen`) manages recurring income/expense
  rules, frequencies, start/end dates, account/category links and generated
  transaction status.
* `/finance/accounts` manages accounts, balances, transfers and account sharing;
  `/finance/categories` manages category trees/subcategories; `/finance/stores`
  manages merchants/stores.
* `/finance/loans/[id]` (`LoanDetailScreen`) shows loan lifecycle, balance,
  rates/tranches, payments, amortisation events, fees and reconciliation.

### Current persistence and engines

The Convex schema mirrors the local-first repository model. Relevant tables are
`finance_accounts`, `finance_transactions`, `finance_categories`,
`finance_recurring`, `finance_loans`, loan tranche/amortisation/notification
tables, `finance_stores`, `finance_goals`, legacy `finance_savings`,
`finance_budgets`, budget rules/links, monthly summaries and sharing grants.
Transactions carry kind, amount, account/category/store, transfer and loan
links, recurring and goal/saving links, and cycle metadata. Accounts support
types, balances and parent accounts; categories support parent trees and
pillars; budgets/rules provide planned amounts and recurrence.

Repositories under `lib/repositories/finance/` are the local boundary:
account, transaction, category, store, recurring, budget/rule, goal/saving,
wealth, emergency-fund, billing-cycle and loan repositories. Convex functions
are sync transport/cloud replicas and re-export pure math where appropriate.
Existing engines include `budgetEngine`, monthly planning, cycle boundaries and
accumulation, recurring occurrence calculation, goal progress/allocation,
French loan amortisation, billing-cycle repair, split transactions and summary
triggers. Hooks in `domains/finance/hooks/` consume these repositories through
the query runtime and invalidate affected scopes. All new parity work must
follow screen → hook → repository → SQLite and must not import Convex from a
repository.

## 4. Excel → App Gap Matrix

| Dimension | Excel mechanics | Current app implementation | Gap classification | Resolution strategy |
|---|---|---|---|---|
| Annual provisions | Sparse month cells, N=`SUM`, O=`N/12`, rounded target | Goals exist; emergency fund is basic | **Missing model** | Sinking-fund entity, monthly plan, actual contributions, due/payment status |
| Emergency runway | 4/5/6 months × basic or no-annual expense; combined targets | Emergency repository and goals, no actuarial scenario | **Partial** | Pure scenario engine with documented assumptions and adjustable months |
| Monthly budget | Leaf rows → spheres → monthly/annual totals | Budget tree, rules and actuals | **Partial/parity adapter** | Map life spheres and annual projections into budget views without duplicate expenses |
| Account funding | Revolut/Sabadell/Credito totals by month | Account balances and transfers | **Missing projection** | Funding projections by account, clearly separate from posted transactions |
| Current-month blocks | Pay-period allocations and `Queda` | Monthly planning only | **Partial; deferred payroll** | Investigation contract; no multi-cycle Sobra/Queda automation |
| Weekly obligations | Day-grid PayPal/Klarna and weekly sums | Loans and recurring rules, no unified agenda | **Missing presentation/model** | Installment obligation records and derived weekly agenda |
| True loans | Not represented in workbook agenda | Full loan lifecycle/amortisation | **Covered** | Link agenda entries optionally; retain loan engine as authority |
| Life spheres/properties | Cuenca, San Miguel, Coche, Peques, Nosotros, Ahorro | Pillars/categories | **Partial taxonomy** | Add dynamic property entities plus configurable cost-center/life-sphere grouping; Pets rows remain excluded |
| Pets | Vet/grooming/basics sheets and annual totals | Generic transactions only | **Explicit OOS** | Document only; do not build Pets feature in these slices |
| Wishlist | Quantity × price + shipping + allocation | No wishlist | **Explicit OOS** | Do not add finance records; reserve future product decision |
| Installment/purchase list | Free text dates and totals | Transactions, recurring and loans | **Partial** | Agenda supports scheduled obligations with optional transaction/loan link |
| Scenario assumptions | 2026/2027 hard-coded income and seasonal values | Active budget/year grid | **Partial** | Versioned projection inputs; no mutation of historical actuals |

## 5. UX/UI Recommendations

Use an editorial-polish aesthetic: warm paper surfaces, ink text, restrained
Victorian accents, thin rules, serif display headings paired with a highly
legible sans-serif body, and tabular numerals for money. Theme values must come
from `useTheme()`; no hard-coded light/dark colors. Suggested tokens are
`space-1..6 = 4, 8, 12, 16, 24, 32`, radius 12 for cards and 20 for sheets,
hairline dividers, accent brass/oxblood/forest, and semantic success/warning/
danger colors with accessible contrast. Prefer one decisive number per card,
short labels, generous whitespace and progressive disclosure.

### Sinking Funds dashboard

Top: year selector and “planned monthly provision” hero. Second: three cards
(`Due soon`, `Funded`, `Needs attention`). Main: grouped fund list with concept,
next due month, target, funded, monthly equivalent and a quiet progress bar.
Tap opens a bottom sheet with month grid, contribution history, edit target,
mark paid and link transaction. A compact “show annual detail” disclosure
reveals every monthly cell; never render a spreadsheet-sized grid by default.

### Actuarial Emergency Runway calculator

Hero states essential monthly burn, current liquid reserve and runway months.
Controls are a segmented 3/4/5/6/12-month selector, expense basis (basic,
basic + annual provisions, custom), and conservative adjustment percentage.
Results show target, gap/surplus, time to target at planned contribution and
assumptions disclosure. A small waterfall explains each included sphere. Save
scenario is optional and never changes actual balances.

### Weekly BNPL/installment agenda

Vertical week rail with date, merchant/obligation, provider badge, account,
amount and status. Header shows this week total and next seven days; overdue is
semantic danger, due soon is brass. Month navigation handles weeks crossing
months. A detail sheet offers mark paid/link transaction, edit due date, and
open linked loan/recurring rule. Use “installment” as neutral copy; reserve
BNPL provider names for the provider field.

### Life-Sphere grouping

Use first-class property cards/chips for each active property (`Cuenca`,
`San Miguel`, or any user-created name), with monthly, annual, account-funding,
and net cost/yield totals. The per-property breakdown is the default detail
view and lists mortgage/rent, recurring bills, utilities, taxes, and linked
accounts. An optional consolidated Housing roll-up sums every property while
keeping each property visible. Alongside those cards, use collapsible sphere
cards for `Vehículo` (loan, fuel, tax, insurance, maintenance), `Vida
Cotidiana / Nosotros` (groceries and household consumables), and `Ahorro`
(reserve allocations). A “why this total?” disclosure lists child categories
and source projections. Never hide a transaction's true category; a property
or sphere is a reporting dimension, not a replacement taxonomy. Pets/Hogar is
only a category/tag mapping, not a Finance screen.

## 6. Information Architecture & Navigation Strategy

Keep the existing five-chip Finance sub-navigation: Overview, Budget, Wealth,
Transactions/Recurrentes surface, and More/Configuration as currently defined
by `FinanceShell` and `tabRoutes`. Do not add four permanent chips. Integrate
as follows:

* Overview gains a “Planning” editorial card linking to Sinking Funds and
  Emergency Runway.
* Wealth owns Sinking Funds and Runway as two sub-sections or a segmented
  control, preserving existing goals.
* Recurrentes/Transactions gains “Agenda” as a filter or secondary action,
  not a new root route.
* Budget owns Life-Sphere grouping and annual/monthly projections through a
  view-mode control; Accounts remains the place for account detail.
* Deep links may use `/finance/wealth/sinking-funds`,
  `/finance/wealth/runway`, and `/finance/agenda`, but back navigation returns
  to the originating chip. Bottom sheets handle create/edit flows.

## 7. Required Implementation Work

### Database and sync model

Add local SQLite-first tables (and matching Convex validators/indexes) for:

* `finance_sinking_funds`: owner/scope, name, sphere/category, target annual
  amount, target date, funding account, active state, notes.
* `finance_sinking_fund_months` or a normalized contribution plan: fund,
  month key, planned amount, actual amount, due date, paid transaction link.
* `finance_runway_scenarios`: assumptions, expense basis, month count,
  adjustment, computed target and optional saved name.
* `finance_installment_obligations`: description/provider, amount, due date,
  installment number/count, account, category, status, recurring/loan/
  transaction links, and source metadata.
 * `finance_life_spheres` and category mappings with stable keys, ordering and
   archive behavior.
 * `finance_properties`: `id`, `userId`, `name`, `type` (`residence`, `rental`,
   `investment`, or `other`), `isActive`, `createdAt`, `updatedAt`, `syncedAt`,
   and `convexId`. Categories, recurring items, loans, sinking funds, and
   transactions have nullable `propertyId` relationships.

All money is integer cents at persistence boundaries. Add ownership/sharing
rules, indexes by owner/date/fund/status, FK remapping for sync, migrations and
Convex codegen. Never store derived totals as the sole authority.

### Repositories and mathematical engines

Create repositories for property CRUD/archive/rename, fund
CRUD/contribution reconciliation, runway scenarios, installment agenda queries,
and sphere/property mappings. Pure engines must cover:

* annual total and monthly provision, including uneven month schedules;
* planned/actual/funded/remaining and due-soon classification;
* runway target = monthly basis × months × (1 + adjustment), with explicit
  rounding and optional annual-provision inclusion;
* weekly grouping across month/year boundaries and installment totals;
* per-property and consolidated housing rollups, net cost/yield, and sphere
  rollups that avoid double-counting transfers, savings and projections;
  explicit property links take precedence over inherited category mappings.

Each engine gets table-driven tests using workbook fixtures (including 2026 and
2027 totals) and edge cases for empty, negative, leap-year and partial-month
inputs.

### Hooks, query runtime, UI, and copy

Add hooks for dashboard summaries, fund detail, runway calculation, agenda
window and sphere rollups. Query keys must include finance scope and date/year;
writes optimistically update SQLite and invalidate only affected scopes.
Implement cards, progress rows, month-detail grid, runway calculator, agenda
rows, property cards/chips, property create/edit/archive sheets, per-property
detail, sphere headers, and consolidated roll-up controls using existing
component conventions.
Add Spanish and English strings for labels, errors, empty states, assumptions,
accessibility labels and confirmation copy. Errors use `ConvexError` codes and
`resolveErrorMessage`; no user-facing string is inline.

## 8. Sliced Workstreams & Task Breakdown

### `finance-sinking-funds-annual-provisions`

Define fund and monthly plan schema, migrations, repository, cents-safe
provision engine, hooks, Wealth dashboard and contribution sheet. Import the
concept/frequency/month schedule represented by `Ahorros 💶`; support actual
transaction linking without auto-posting. Acceptance fixtures must reproduce
2,852.79 annual known provisions and the 237.7325 monthly equivalent before
rounding, plus the rounded 3,000 target as a user-entered target.

### `finance-actuarial-emergency-runway`

Build the pure runway/scenario engine and saved assumptions model. Integrate
basic monthly burn, annual provisions, liquid accounts and user-selected
months. Reproduce 2027's 1,468.18 annualized basic monthly value and 4/5/6
month scenarios within documented cent/rounding rules, while distinguishing
scenario output from actual emergency-fund balance.

### `finance-weekly-installment-agenda`

Model scheduled obligations and provider/installment metadata, build weekly
query/grouping engine, agenda UI and link actions. Reproduce the workbook's
weekly totals (613.34, 520.74, 326.71, 256.71) in fixtures. Support cross-month
weeks, overdue status, partial payment and linked loan/recurring records.

### `finance-life-sphere-cost-centers`

Implement dynamic `finance_properties` and stable property/sphere mappings over
existing category trees, monthly/annual rollups, account funding view, net
cost/yield, and Budget integration. Preserve category truth and avoid duplicate
transaction totals. Each property is a first-class card/filter (including the
workbook's separate Cuenca and San Miguel blocks), with optional consolidated
housing roll-up. Keep Vehículo, Vida Cotidiana/Nosotros, and Ahorro mappings as
specified. Do not create the workbook Pets/Wishlist feature; generic existing
categories remain usable.

### Architectural investigation: `finance-pay-cycle-surplus-investigation`

Document `Mes actual` block semantics, date/pay-cycle identity, carry-forward,
multi-income and correction rules, and interaction with billing cycles. Produce
an ADR or explicit deferred decision and fixture proposal only. It must not
implement the deferred multi-cycle payroll Sobra/Queda engine.

## 9. Prioritization, Dependency Graph, and Phased Roadmap

Dependency graph: `sinking-funds` → `runway`; `sinking-funds` → `life-spheres`;
existing loans/recurring infrastructure → `installment-agenda`; all four may
consume the shared money/date utilities. The pay-cycle investigation is
independent and must finish before any future payroll implementation.

* **Phase 0 — contracts and fixtures:** freeze workbook extraction, cents and
  rounding policy, ownership/scope model, and golden totals.
* **Phase 1 — annual planning:** ship sinking funds and contribution
  reconciliation, then expose it from Wealth.
* **Phase 2 — resilience:** ship runway scenarios using Phase 1 annual
  provisions and account balances.
* **Phase 3 — obligations:** ship weekly agenda, then link existing recurring
  and loan details.
* **Phase 4 — reporting:** ship dynamic property/sphere mappings and Budget
  rollups; audit per-property and consolidated housing totals for no double
  counting.
* **Phase 5 — investigation:** publish pay-cycle ADR and explicitly retain the
  deferred status unless a new approved task changes scope.

## 10. Verifiable Acceptance Criteria

1. A workbook fixture manifest names every populated cell/formula in all seven
   sheets, with Pets and Extras marked inventory-only and the two scope
   constraints enforced in tests and UI copy.
2. Users can create, edit, archive and fund annual provisions locally while
   offline; planned, actual, remaining and monthly-equivalent values survive
   restart and sync without duplicate transactions.
3. Golden calculations reproduce the workbook's 2026/2027 annual, monthly,
   provision and runway examples using documented cent rounding; changing an
   assumption changes only the scenario.
4. Runway output shows basis, months, adjustment, current liquid reserve, target
   and gap, with an accessible assumptions disclosure and no network dependency
   for first render or write.
5. Agenda fixtures reproduce all four weekly totals, correctly group
   cross-month weeks, distinguish scheduled from posted, and link rather than
   duplicate loan/recurring/transaction records.
6. Each property can be created, renamed, edited, archived, filtered, and
   synced offline without schema changes; Cuenca and San Miguel remain
   distinct with their own linked accounts and bills. Per-property detail is
   the default, and a consolidated housing roll-up reconciles to the sum of
   visible properties without hiding them.
7. Life-sphere rollups reconcile to category totals and account projections;
   transfers, savings contributions and actual expenses are each counted once.
8. Existing routes and five-chip navigation remain usable, deep links are
   reachable, bottom sheets are dismissible, and no root navigation chip is
   added solely for parity.
9. All new visible copy exists in `i18n/es.ts` and `i18n/en.ts`; theme tokens,
   accessibility labels, loading/empty/error states and `resolveErrorMessage`
   are covered.
10. Repository tests cover ownership, property CRUD/archive, migrations, sync FK remapping, date
   boundaries, rounding, idempotent reconciliation and offline-first writes;
   validation commands from `docs/architecture/validation.md` pass.
11. No implementation creates Pets/Wishlist Finance features or automatic
    multi-cycle payroll Sobra/Queda. The investigation task produces only a
    durable architectural decision and the plan remains explicit about both
    exclusions.
