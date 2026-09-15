# Pass A observations — full-visual-audit-2026-09-16

Playwright subagent, 2026-09-15, dev target `joyous-goldfinch-620` at
`localhost:8081`, dev-test login (e2e-dev@recuerdos.local), cupcake theme,
desktop 1280x800 / mobile 390x844. All 18 targets captured (36 PNGs).

## root
- Data: RESUMEN row all zeros (Saldo actual 0,00 / Disponible 0,00 / Ahorros 0,00 / Inversiones 0,00); MES row with real data (Ingresos 23.500,00 / Gastos 7.585,00 / Crédito 399,99 / Fijos 6.650,00); ACTIVIDAD: Entreno "Hoy / Sin rutina asignada / Pasos 0", Salud "Último registro 09/14/2026 / 31 registros"; ACCIONES RÁPIDAS: Añadir transacción, Abrir finanzas.
- Reachable via: GlobalTabBar "Inicio" (used); HeaderHomeTitle; PublicOnlyRoute redirect.
- Desktop (screenshots/root-desktop.png): RESUMEN row is four zero cards while MES row is populated — the top of the page reads "nothing" even though the account has 33 transactions; Gastos 7.585,00 and Crédito 399,99 here contradict /finance's MES (Gastos 7.984,99 / Crédito 0,00), so two different "this month" numbers are visible one screen apart.
- Mobile (screenshots/root-mobile.png): identical content stacked vertically; all cards fit above the bottom nav; same Gastos/Contradiction vs /finance; no sections hidden vs desktop.
- Theming: —
- Console: —

## finance
- Data: Resumen tab: SALDO TOTAL 0,00 (Total/Disponible/Ahorros 0,00), MES (Ingresos 23.500,00 / Gastos 7.984,99 / Crédito 0,00, "34% del presupuesto consumido"), PRÉSTAMOS 0,00/0,00, PAGOS RECURRENTES (Presupuesto 6.650,00 / Real 0,00, "0% del presupuesto usado"); Movimientos tab: 33 tx under "AYER · 14 sept" (Saldo inicial 350,00; Compra supermercado 120,00; Sueldo 1.800,00; Alquiler 850,00; Gasolina 60,00; Farmacia 25,00; Streaming Spotify 11,99; Ropa Zara 250,00; Cine 18,00; Ahorro programado 200,00…), "14 movimientos programados", and "No vinculada a un ciclo de pago" badges on credit-card rows.
- Reachable via: GlobalTabBar "Finanzas" (used); finance chip; HomeScreen "Abrir finanzas".
- Desktop (screenshots/finance-desktop.png): credit-card rows carry a third unlabeled amount column (350,00 → 470,00 → 481,99 → 731,99 running balance) that never gets a label in the accessibility tree; two stacked tab pairs (7 finance chips + Resumen/Movimientos) make the header zone dense.
- Mobile (screenshots/finance-mobile.png): chip bar becomes a scrollable 7-chip row above the same tabs; tx rows are compact; the running-balance column and cycle badges render the same as desktop; nothing clipped.
- Theming: —
- Console: —

## finance-budget
- Data: Presupuesto tab (Septiembre): 4 pillars — Ingresos 23.500,00/21.700,00 (2 categorías), Gastos 7.984,99/6.650,00 (6 categorías), Ahorros 0,00/0,00, Inversiones 0,00/0,00 — each with "Ver ▸"; "Sincronizar presupuesto" disabled; view modes Burbujas/Lista/Planificación/Fondos por cuenta (Lista active). Configuración tab: "+ Crear presupuesto" and "Aún no tienes presupuestos. Crea el primero."
- Reachable via: finance chip "Presupuesto" (used); useBudgetViewMode view push.
- Desktop (screenshots/finance-budget-desktop.png): internal contradiction — an active plan exists (6.650,00 planned / 34% consumed) yet the Configuración tab says there are no budgets; the empty-state CTA invites creating one that would duplicate the implicit plan.
- Mobile (screenshots/finance-budget-mobile.png): same content; the 4 view-mode buttons fit in one row; pillar cards stack; empty Configuración state identical.
- Theming: —
- Console: —

## finance-wealth
- Data: all-zero balances (TOTAL EN CUENTAS DE AHORRO 0,00 / ASIGNADO A METAS 0,00 / AHORRO LIBRE 0,00); AHORROS: one "Ahorro general" (Libre) card, ACTUAL 0,00, OBJETIVO —, RESTANTE —; INVERSIONES: TOTAL EN CUENTAS DE INVERSIÓN 0,00, ACTIVOS REGISTRADOS 1 → "TaskF asset" (Otro) ACTUAL 0,00; Configuración: PRIORIDAD DE DISTRIBUCIÓN 1. Fondo de emergencia / 2. Ahorro para gasto / 3. Metas / 4. Libre, "No hay objetivos seleccionados", "+ Añadir grupo".
- Reachable via: finance chip "Patrimonio" (used).
- Desktop (screenshots/finance-wealth-desktop.png): mostly empty; the single seeded asset is named "TaskF asset" (test artifact name, type "Otro") which reads as junk data on an otherwise empty screen.
- Mobile (screenshots/finance-wealth-mobile.png): same sections stacked; zero values dominate; nothing hidden vs desktop.
- Theming: —
- Console: —

## finance-recurrentes
- Data: PREVISIÓN ANUAL card 0,00 with all 12 months at 0,00 ("No hay obligaciones anuales divididas"), "Cuadrícula anual de recurrentes 1"; summary INGRESOS RECURRENTES 21.700,00 / GASTOS Y PRÉSTAMOS 6.650,00 / BALANCE NETO 15.050,00; list shows 14 rows: "DevSeed · Nómina mensual" ×7 (+3.100,00, Mensual · día 28) and "DevSeed · Alquiler mensual" ×7 (−950,00, Mensual · día 1) — the 2 seeded recurrings each rendered 7 times.
- Reachable via: finance chip "Recurrentes" (used); Resumen "Ver planificación" / "Ver préstamos".
- Desktop (screenshots/finance-recurrentes-desktop.png): the 14-row list is 7 identical pairs — no dedup; PREVISIÓN ANUAL (all 0,00) contradicts the 21.700,00 income total shown on the same screen.
- Mobile (screenshots/finance-recurrentes-mobile.png): the duplicated list makes the screen very long to scroll; every card carries an "Editar" affordance, so 14 edit targets exist for 2 real entities.
- Theming: —
- Console: —

## finance-configuration
- Data: SALDO TOTAL 0,00 / DEUDA EN CRÉDITO 0,00 + sort buttons; 5 accounts: DevSeed · Ahorro (Ahorros, 0,00, EUR), DevSeed · Nómina (Corriente, 0,00), Tarjeta de crédito (Gastado 0,00 / Disponible 1.500,00 / Límite 1.500,00, "0% Gastado", "Cargo automático en Banco principal"), Caja de ahorros (Ahorros, 0,00), Banco principal (Corriente, 0,00 / Deuda tarjetas 0,00 / Disponible —).
- Reachable via: finance chip "Cuentas" (used — sole entry).
- Desktop (screenshots/finance-configuration-desktop.png): byte-identical content to /finance/accounts (same 5 cards, same header) — duplicate screen at two URLs; page title is "Configuración" while the content is the accounts list, a label/content mismatch.
- Mobile (screenshots/finance-configuration-mobile.png): same duplication as desktop; account cards stack full-width; nothing clipped.
- Theming: —
- Console: —

## finance-accounts
- Data: identical to finance-configuration — same 5 account cards (DevSeed · Ahorro, DevSeed · Nómina, Tarjeta de crédito with "Reparar ciclo", Caja de ahorros, Banco principal), SALDO TOTAL 0,00, DEUDA EN CRÉDITO 0,00.
- Reachable via: OverviewScreen "Ver cuentas" (used); no chip points here — the "Cuentas" chip goes to /finance/configuration.
- Desktop (screenshots/finance-accounts-desktop.png): indistinguishable from the configuration screen except page title ("Cuentas"); no visual cue that two URLs show the same screen; the "Cuentas" chip is not highlighted when on this route.
- Mobile (screenshots/finance-accounts-mobile.png): same; the chip bar shows no pressed state on this route (not in FINANCE_NAV_ITEMS).
- Theming: —
- Console: —

## finance-categories
- Data: 10 root categories — DevSeed · Nómina, DevSeed · Salud, DevSeed · Comida (1 subcategorías), DevSeed · Hogar (2 subcategorías), Ocio, Salud, Transporte, Hogar, Sueldo, Comida — each with a share icon; subcategories only hinted by counts.
- Reachable via: CategoriesStoresBar "Categorías" on /finance/recurrentes and /finance/budget Configuración (used via recurrentes).
- Desktop (screenshots/finance-categories-desktop.png): 2-column DataCard grid, consistent; "DevSeed · X" prefixed names (per-account seeded categories) sit next to plain names (Ocio, Sueldo…), making ownership invisible.
- Mobile (screenshots/finance-categories-mobile.png): cards stack single-column; share icons remain tappable; content identical to desktop.
- Theming: category dots use per-data colors with primary fallback (data color, not theme token) — consistent with theming.md.
- Console: —

## finance-stores
- Data: 11 rows: "DevSeed · Farmacia Centro" ×4, "DevSeed · Mercadona" ×4, plus Zara, Spotify, "Mercadona" — the 2 seeded stores each appear 4 times (duplicate rows, not deduped); each row has a share icon.
- Reachable via: CategoriesStoresBar "Tiendas" on /finance/recurrentes and /finance/budget Configuración (used via recurrentes).
- Desktop (screenshots/finance-stores-desktop.png): the list is dominated by 8 duplicate rows of 2 stores; no per-store metadata (no transaction count, no last-used), so duplicates are indistinguishable from each other.
- Mobile (screenshots/finance-stores-mobile.png): 2-column chip-style grid of 11 near-identical cards; duplication even more conspicuous.
- Theming: —
- Console: —

## root-help-stat
- Data: sheet titled "Saldo actual" with one line of help text — "Suma del saldo de todas tus cuentas corrientes." — and a Cerrar button. No form.
- Reachable via: "?" (Más información) buttons on each root stat card (used: Saldo actual).
- Desktop (screenshots/root-help-stat-desktop.png): small centered card; text explains the stat but the stat itself reads 0,00, so the help describes a value that looks empty.
- Mobile (screenshots/root-help-stat-mobile.png): centered card, same content; fits comfortably.
- Theming: —
- Console: —

## finance-transaction-editor
- Data: empty create state "Añadir transacción": receipt-scan icon, amount 0,00 €, "Dividir este movimiento" toggle; fields NOMBRE (placeholder), TIPO chips (Ingreso/Gasto/Transferencia), FECHA 09/15/2026, HORA HH:mm, CUENTA "Seleccionar cuenta", CATEGORÍA "Seleccionar categoría", TIENDA "Sin tienda"; Guardar button.
- Reachable via: "Crear" FAB on /finance (used); also row taps / empty-state CTAs.
- Desktop (screenshots/finance-transaction-editor-desktop.png): centered ≤560 card; all pickers unselected, so the form is a wall of "Seleccionar…" placeholders — the only pre-filled values are date and amount 0,00.
- Mobile (screenshots/finance-transaction-editor-mobile.png): effectively full-screen sheet; same fields stacked; pickers remain tappable; no clipping.
- Theming: —
- Console: —

## finance-filters
- Data: "Filtros" sheet: Categoría "Todas las categorías", Cuenta "Todas las cuentas", Tienda "Todas las tiendas", Rango de fechas (Mín./Máx. date pickers, empty), Importe € (Mín. 0 / Máx. 0), footer "Limpiar todo" (disabled) + Aplicar.
- Reachable via: "Filtros" chip on the Movimientos tab of /finance (used).
- Desktop (screenshots/finance-filters-desktop.png): centered card; with no filters active "Limpiar todo" is disabled while "Aplicar" is enabled — two footer buttons with confusing affordance when the sheet is empty.
- Mobile (screenshots/finance-filters-mobile.png): near-full-screen sheet; rows stack; date/amount inputs pair side-by-side without cramping.
- Theming: —
- Console: —

## finance-split-transaction
- Data: "Dividir movimiento — 2026-09-15 · 0,00 €": Total a repartir 0,00 €; parent row (Limpiar selección, Nombre placeholder, date 09/15/2026); "Restante: 0,00 €"; Añadir línea / Repartir buttons; 2 pre-created lines (#1, #2) each with amount 0,00 €, "Seleccionar categoría", "Nota (opcional)"; Guardar disabled.
- Reachable via: "Dividir este movimiento" inside the open transaction editor (used); also split badge on rows.
- Desktop (screenshots/finance-split-transaction-desktop.png): tall centered sheet; the two empty lines look like an error state (all zeros) — nothing signals that lines #1/#2 are ready-to-fill templates.
- Mobile (screenshots/finance-split-transaction-mobile.png): near-full-screen; the per-line rows (amount + category + note) are dense but tappable; Guardar stays disabled at the bottom.
- Theming: —
- Console: —

## finance-accounts-account-form
- Data: "Añadir" form: Nombre de cuenta (placeholder "Banco principal"), Tipo de cuenta chips (Corriente/Ahorros/Inversiones/Crédito), Saldo inicial 0,00 €, Moneda EUR; Crear button. Credit-only fields (parent/limit/paymentDay…) not shown for non-credit types.
- Reachable via: "Añadir" FAB on /finance/accounts (used); also card "Editar".
- Desktop (screenshots/finance-accounts-account-form-desktop.png): compact centered card; the name placeholder "Banco principal" suggests a real existing account, which is misleading on an empty form.
- Mobile (screenshots/finance-accounts-account-form-mobile.png): near-full-screen sheet; type chips in a 2×2 grid; no cramping.
- Theming: —
- Console: —

## finance-categories-category-form
- Data: "Añadir" form: Nombre de categoría (placeholder "Comida"), Color: "Auto" + 16 fixed swatches (#EF4444, #F97316, #F59E0B, #84CC16, #22C55E, #14B8A6, #06B6D4, #3B82F6, #6366F1, #8B5CF6, #A855F7, #EC4899, #78716C, #6B7280, #0EA5E9, #10B981), CATEGORÍAS PADRE "Sin categoría padre"; Crear button.
- Reachable via: "+ Añadir" on /finance/categories (used); also row taps and "+ subcategoría".
- Desktop (screenshots/finance-categories-category-form-desktop.png): 16-swatch grid fills most of the sheet; "Auto" is the only swatch that is not a fixed hex.
- Mobile (screenshots/finance-categories-category-form-mobile.png): near-full-screen; swatches wrap to a dense grid — small tap targets but consistent size.
- Theming: the 16 swatches are hardcoded Tailwind hex values (a fixed data-color palette, not theme tokens) — they never change between cupcake/modern; matches theming.md's "data colors" carve-out but is worth recording as the only non-token color surface in pass A.
- Console: —

## finance-stores-store-form
- Data: "Añadir" form: single field Nombre de la tienda (placeholder "Mercadona"); footer Cancelar + Crear. (Delete action exists only in edit mode.)
- Reachable via: "+ Añadir" on /finance/stores (used); also row taps.
- Desktop (screenshots/finance-stores-store-form-desktop.png): very small centered card for a single input; the Cancelar/Crear footer pair is the only place in this pass where both a cancel and a primary action exist side by side.
- Mobile (screenshots/finance-stores-store-form-mobile.png): centered card (not bottom sheet); generous padding; nothing cramped.
- Theming: —
- Console: —

## finance-recurrentes-recurring-form
- Data: "Añadir" form: Nombre (placeholder "Alquiler"), Tipo chips (Gasto/Ingreso), Importe 500 (placeholder), Frecuencia chips (Manual/Diario/Semanal/Quincenal/Mensual/Cada N meses/Anual/Cada N años), weekendRule switch "Esperar al primer día hábil…", Día del mes 1, Cuenta "Seleccionar cuenta", Categoría "Seleccionar categoría"; Crear button.
- Reachable via: "Añadir" FAB on /finance/recurrentes → "+ Recurrente" (used); also row "Editar".
- Desktop (screenshots/finance-recurrentes-recurring-form-desktop.png): tall centered sheet; the 8 frequency chips and the long switch description make the form the tallest of the finance modals; default values (500, day 1) look pre-filled on an empty form.
- Mobile (screenshots/finance-recurrentes-recurring-form-mobile.png): near-full-screen; frequency chips wrap 2-per-row; the weekend switch + description stack without clipping.
- Theming: —
- Console: —

## finance-recurrentes-loan-form
- Data: "Añadir" form: switches "El primer pago empieza el mes que viene", "Primer mes solo intereses (cuota extra)"; Tipo chips (Fijo/Variable/Mixto); Nombre; Cantidad prestada 10.000,00 € (placeholder); Interés (TAE) 5 % (placeholder); Plazo (meses) 60 (placeholder); Fecha de inicio 09/15/2026; Día de pago 1; weekend switch "Cobrar el último día hábil…"; Cuenta; Categoría; Crear button.
- Reachable via: "Añadir" FAB on /finance/recurrentes → "+ Préstamo" (used); also loan row pencil (no loans seeded, so FAB is the only live path).
- Desktop (screenshots/finance-recurrentes-loan-form-desktop.png): the tallest form in pass A — 12+ controls in one centered sheet; placeholder values (10.000 € / 5 % / 60) read as a pre-computed loan, not defaults.
- Mobile (screenshots/finance-recurrentes-loan-form-mobile.png): near-full-screen sheet; all controls stacked and tappable; no section hidden vs desktop, but the sheet height means the header (title + close) scrolls out of reach while editing lower fields.
- Theming: —
- Console: —
