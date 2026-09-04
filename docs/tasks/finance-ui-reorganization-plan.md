# Task: Finance Domain UI Reorganization & Information Architecture Cleanup

Status: in-progress
Date: 2026-09-04
Objective: Reorganize the scattered and fragmented UI of the Finance domain into a clean, hierarchical, and intuitive experience while preserving aesthetic tokens and local-first architecture.

---

## 1. Problem Statement & Audit Findings

1. **Navigation Clutter & 4-Level Nesting**:
   - Bottom Tab Bar → Finance Section Chips (`Resumen`, `Presupuesto`, `Patrimonio`, `Recurrentes`, `Cuentas`) → Segmented Sub-tabs (`Resumen`/`Movimientos`, `Presupuesto`/`Configuración`) → View selectors (`Burbujas`/`Lista`/`Planificación`/`Fondos`).
2. **Duplicate Ledger Content in `/finance`**:
   - `Resumen` renders both the entire summary cockpit AND the full transaction list.
   - `Movimientos` tab renders the identical transaction list with the same filters.
3. **Redundant & Confusing KPI Cards**:
   - Top overview bar shows `TOTAL` / `DISPONIBLE` / `AHORROS + INVERSIONES`.
   - Immediately below is `SALDO TOTAL` card showing `SALDO ACTUAL` / `DISPONIBLE` / `AHORROS`.
4. **Scattered Configuration & Catalogs**:
   - `Categorías` & `Tiendas` floating buttons are duplicated across Budget and Recurrentes.
   - `Cuentas` points to `/finance/configuration`.
   - Each sub-screen contains partial settings.
5. **Overwhelming Density in Recurrentes**:
   - 12-month annual matrix table causes severe horizontal and vertical scrolling overload on mobile.

---

## 2. Target Architecture

```
Finance Section Tabs (Top):
  [ Resumen ]       [ Movimientos ]      [ Presupuesto ]      [ Patrimonio ]
```

### 2.1 Resumen (`/finance`)
- **Primary Hero Card**: Total Net Worth (`Patrimonio Neto`) & Liquid Available (`Disponible Líquido`), plus Account quick-balances.
- **Monthly Pulse Card**: Income vs Expenses progress bar, burn rate %, and net cashflow.
- **Upcoming Obligations Card**: Quick preview of next 3-5 upcoming recurring bills / loan installments.
- **Quick Actions & Navigation Links**: Direct links to Accounts (`Cuentas`), Categories, Stores.

### 2.2 Movimientos (`/finance/transactions` or dedicated Movimientos tab)
- Dedicated ledger view with sticky filters (Scope: Personal/Todo, Type: Todos/Gastos/Ingresos/Transferencias, Search, Date/Category).
- Clean date-grouped transaction list with FAB to add transactions.

### 2.3 Presupuesto (`/finance/budget`)
- Clean month selector + Simplified view switcher:
  - `Burbujas` (Visual interactive bubbles)
  - `Lista` (Hierarchical categories & spending bars)
  - `Planificación` (Funding / envelopes / year view)
- Overflow/sheet button for budget management (Rename, Duplicate, Share, Archive).

### 2.4 Patrimonio & Recurrentes (`/finance/wealth` & `/finance/recurrentes`)
- **Wealth**: Structured into 3 clear cards:
  1. Liquid Cash & Savings vs Unallocated.
  2. Sinking Funds & Emergency Reserve (progress bars, quick top-up).
  3. Investment Portfolio & Asset Breakdown.
- **Recurrentes**: Clean agenda view with monthly totals, collapsible annual projection sheet, and categorized recurring items/loans.

---

## 3. Phased Implementation Plan

- **Phase 1: Navigation Streamlining & Ledger Separation**
  - Update `FinanceSectionChips` and route mappings.
  - Separate Overview dashboard from full transaction ledger (`/finance` vs `/finance/transactions` or clear segmented view).
  - Clean up duplicate `Movimientos` rendering.

- **Phase 2: Overview & Dashboard Consolidation**
  - Consolidate duplicate KPI summary boxes into a unified Financial Hero Card.
  - Streamline Monthly Pulse, Upcoming Bills, and Account preview cards.

- **Phase 3: Budget & Recurrentes Views Polish**
  - Simplify Budget view modes and declutter sub-bars.
  - Polish Recurrentes view, replacing rigid 12-column overflow matrix with a clean collapsible agenda / projection component.

- **Phase 4: Accounts, Settings & Visual Verification**
  - Standardize Account list cards and contextual action menus.
  - Run Playwright visual verification across all reorganized screens to ensure no regression and verify the aesthetic.
