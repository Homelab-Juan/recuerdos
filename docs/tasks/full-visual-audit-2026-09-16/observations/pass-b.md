# Pass B observations — full-visual-audit-2026-09-16

Playwright subagent, 2026-09-15, dev target `joyous-goldfinch-620` at
`localhost:8081`, dev-test login (e2e-dev@recuerdos.local), cupcake theme,
desktop 1280x800 / mobile 390x844. All 15 targets captured (30 PNGs, plus
bonus `finance-wealth-goal-type` pair = 32 on disk). Zero console errors
session-wide (warnings only).

Capture-timing note: 6 pre-existing pass-B desktop PNGs were taken mid
sheet/route transition and show two overlapping surfaces (see Anomalies at
end). Each was re-verified live at 1280x800 this run; the desktop lines
below describe both the PNG artifact and the verified actual content.
No desktop PNG was rewritten (all present on disk).

## finance-summary
- Data: NOT empty (contradicts ROUTE_INVENTORY "Empty state" claim): 4 saved monthly summaries. Comparison table — septiembre 2026: 1800,00 / 1334,99 / 399,99 / 465,01; agosto: 3100,00 / 1253,25 / 0,00 / 1846,75; julio: 3100,00 / 1198,95 / 0,00 / 1901,05; junio: 3100,00 / 1217,65 / 0,00 / 1882,35 (Ingresos/Gastos/Crédito/Neto). Per-month sections: Categorías (sept uses plain names — Comida 120,00, Sueldo 1800,00, Hogar 850,00, Transporte 60,00, Salud 25,00, Ocio 279,99 — older months use "DevSeed · X" prefixed names), Recurrentes (sept "Sin datos"; older "DevSeed · Alquiler mensual 950,00"), Préstamos "Sin datos" all months, Aportaciones "Sin aportaciones registradas en este resumen.", Movimientos por cuenta "Sin movimientos por cuenta en este resumen."
- Reachable via: finance chip "Resumen mensual" (used).
- Desktop (screenshots/finance-summary-desktop.png): PNG is a corrupted composite — the "Gastos por hora y por tienda" screen is overlapping the summary content (mid-route-transition capture; two route screens rendered at once in the image). Re-verified live: the route renders fine on its own, same 4-month table + month cards as mobile.
- Mobile (screenshots/finance-summary-mobile.png): same content stacked; 5-column table fits, month sections scroll; nothing clipped. September numbers contradict /finance's MES (Ingresos 1800,00 vs 23.500,00; Gastos 1334,99 vs 7.984,99 — diff exactly the 6.650,00 planned recurrings; Crédito 399,99 vs 0,00), and "Recurrentes: Sin datos" for the current month despite 6.650,00 of planned recurring spend.
- Theming: —
- Console: —

## finance-spending-by-hour-store
- Data: "21 de 33 movimientos tienen hora. / 14 de 33 movimientos tienen tienda." Por hora table (9 rows: 09:00 3·2850,00; 10:00 4·192,90; 11:00 1·23,75; 12:00 2·78,55; 13:00 1·55,60; 17:00 1·42,15; 18:00 3·255,50; 19:00 1·67,25; 20:00 1·104,15). Por tienda table (5 rows: DevSeed · Mercadona 8·561,05; Zara 1·250,00; Mercadona 1·120,00; DevSeed · Farmacia Centro 3·78,80; Spotify 1·11,99).
- Reachable via: finance chip "Hora y tienda" (used).
- Desktop (screenshots/finance-spending-by-hour-store-desktop.png): PNG shows only "Cargando..." centered — captured before the local data settled. Re-verified live: renders fully after ~4 s (both tables); the loading state is transient, not stuck.
- Mobile (screenshots/finance-spending-by-hour-store-mobile.png): two tables stacked; rows compact, nothing clipped. Findings: the "21 de 33 tienen hora" count doesn't reconcile with the 17 rows the hour table lists (and 21+14=35 > 33 total, so the two stats count overlapping sets); "DevSeed · Mercadona" and "Mercadona" appear as two separate store rows (duplicate-store seed, same finding as /finance/stores).
- Theming: —
- Console: —

## finance-loans-sample
- Data: unknown id (`00000000-0000-0000-0000-000000000001`) → "Cargando..." forever — no not-found, no error, no back affordance besides the chip bar. Seed creates no loans, so no real id exists; the route is data-dead.
- Reachable via: no nav path (Recurrentes/Planning loan rows are data-driven and empty); direct URL only (used).
- Desktop (screenshots/finance-loans-sample-desktop.png): "Cargando..." in a large empty framed area — the entire content zone waits indefinitely; indistinguishable from a slow load.
- Mobile (screenshots/finance-loans-sample-mobile.png): same, "Cargando..." centered in a very large empty space under the chips.
- Theming: —
- Console: —

## finance-budget-create-budget
- Data: "Crear presupuesto" modal: "Dale un nombre a tu presupuesto." + textbox pre-filled with "Mi presupuesto" + Cancelar / Crear.
- Reachable via: /finance/budget → Configuración tab → "+ Crear presupuesto" (used).
- Desktop (screenshots/finance-budget-create-budget-desktop.png): PNG shows two overlapping modals (the "Tipo presupuesto" pillar picker ghosted under the "Crear presupuesto" card — transition artifact). Re-verified live: a single small centered card, clean.
- Mobile (screenshots/finance-budget-create-budget-mobile.png): near-full-screen centered card; the pre-filled "Mi presupuesto" value reads as an actual existing budget rather than a placeholder, and there's no hint of what a budget is for beyond the name.
- Theming: —
- Console: —

## finance-budget-settings
- Data: NOT CAPTURABLE as a modal — the pencil exists only on budget rows, and the Configuración (Plantillas) tab shows "Aún no tienes presupuestos. Crea el primero." (no rows, so no pencil). Captured that empty state (identical to the existing desktop PNG, which also shows the empty tab, not a modal).
- Reachable via: /finance/budget → Configuración tab (used).
- Desktop (screenshots/finance-budget-settings-desktop.png): empty Plantillas state: Categorías/Tiandes bar, "Configuración" header, "+ Crear presupuesto", "AÚN NO TIENES PRESUPUESTOS. CREA EL PRIMERO." — large void below on 1280x800.
- Mobile (screenshots/finance-budget-settings-mobile.png): same; the CTA sits alone in a mostly empty screen. Finding: the rename/archive settings modal is unreachable in the seeded state — it can only be exercised after creating a budget, while an implicit monthly plan (6.650,00 planned) is simultaneously active on the Presupuesto tab; the two "budget" concepts (implicit plan vs named templates) are never connected in the UI.
- Theming: —
- Console: —

## finance-budget-create-pillar
- Data: "Tipo presupuesto" modal: 4 pillar cards — 📥 Ingresos, 📤 Gastos, 🐷 Ahorros, 📈 Inversiones.
- Reachable via: /finance/budget (Burbujas view) → "Crear" FAB (used).
- Desktop (screenshots/finance-budget-create-pillar-desktop.png): clean centered card, 4 full-width rows with emoji icons; nothing unclear.
- Mobile (screenshots/finance-budget-create-pillar-mobile.png): effectively full-screen sheet; 4 large cards, comfortable tap targets; same content as desktop.
- Theming: —
- Console: —

## finance-budget-create-type
- Data: "¿Qué quieres crear?" sheet (appears only after the Ahorros pillar; Gastos/Ingresos skip it and go straight to the rule form): "Fijo mensual — Define un importe mensual de ahorro fijo." / "Meta de ahorro — Ahorra una cantidad objetivo, con una fecha límite opcional." + Cancelar.
- Reachable via: /finance/budget Burbujas → "Crear" FAB → 🐷 Ahorros (used).
- Desktop (screenshots/finance-budget-create-type-desktop.png): clean centered card, 2 option rows; the inconsistent step count (type step for Ahorros only) is the notable observation.
- Mobile (screenshots/finance-budget-create-type-mobile.png): same two options stacked full-width; no cramping.
- Theming: —
- Console: —

## finance-budget-rule-form
- Data: "Nuevo presupuesto" form (Gastos pillar): CATEGORÍA pre-filled "DevSeed · Nómina" with "Limpiar selección", IMPORT E empty (placeholder ej. 450), TIPO DE PRESUPUESTO Puntual (este mes)/Recurrente, FRECUENCIA Mensual/Anual, Crear.
- Reachable via: /finance/budget Burbujas → "Crear" FAB → 📤 Gastos (used).
- Desktop (screenshots/finance-budget-rule-form-desktop.png): PNG shows two overlapping forms ("Nueva meta" goal form ghosted under the "Nuevo presupuesto" rule form — transition artifact). Re-verified live: single clean form.
- Mobile (screenshots/finance-budget-rule-form-mobile.png): near-full-screen; the pre-filled category is the oddity — a Gastos rule defaults to "DevSeed · Nómina", a salary/income-named category, so the first impression is a rule for the wrong pillar.
- Theming: —
- Console: —

## finance-budget-goal-form
- Data: "Nueva meta" form (Ahorros → "Meta de ahorro"): Nombre (placeholder "Metas"), Pilar financiero Ahorros/Inversiones, Importe objetivo (Ej. 1500), Fecha límite (opcional) "Seleccionar fecha", Ritmo mensual (opcional) (Ej. 100, "Sobrescribe la aportación mensual calculada."), Crear.
- Reachable via: /finance/budget Burbujas → "Crear" FAB → 🐷 Ahorros → "Meta de ahorro" (used).
- Desktop (screenshots/finance-budget-goal-form-desktop.png): clean centered card; the title row sits flush against the Presupuesto/Configuración tab row (visually tight).
- Mobile (screenshots/finance-budget-goal-form-mobile.png): near-full-screen; fields stack cleanly; identical field set to the wealth "Nueva meta" form (same component reused across domains).
- Theming: —
- Console: —

## finance-budget-funding-sources
- Data: "Orígenes de fondos preferidos — Orden de prioridad para cubrir gastos y transferencias" modal: "Restablecer orden por defecto" + 3 account-type groups with per-account checkbox, balance, reorder arrows — Corriente #1 (Banco principal 0,00; DevSeed · Nómina 0,00), Ahorros #2 (Caja de ahorros 0,00; DevSeed · Ahorro 0,00), Inversiones #3 (0 Cuentas → renders the raw string "common.empty" — untranslated i18n key) + Listo. Behind it, the "Fondos por cuenta" view shows "Necesario este mes 6660,00 € / Necesitas enviar 6650,00 €" and a "Planificado sin cuenta 10,00 €" warning.
- Reachable via: /finance/budget → "Fondos por cuenta" view → "Personalizar orígenes" (used).
- Desktop (screenshots/finance-budget-funding-sources-desktop.png): PNG shows the funding modal overlapping the Ocio bubble transactions sheet (transition artifact). Re-verified live: single clean modal; "common.empty" confirmed in the Inversiones group at 1280x800 as well.
- Mobile (screenshots/finance-budget-funding-sources-mobile.png): near-full-screen; groups stack, the "common.empty" row is visible in Inversiones; "Máx"/balances are all 0,00 €. Findings: raw i18n key leaked to UI (bug); the header math (6660,00 vs 6650,00) is unexplained until the "Planificado sin cuenta 10,00 €" warning is read; the plan asks DevSeed · Nómina (balance 0,00) to send 6650,00 €.
- Theming: —
- Console: —

## finance-budget-bubble-transactions
- Data: Tapping the "DevSeed · Hogar" bubble first drills into a sub-view ("Volver" + 2 sub-bubbles: DevSeed · Hogar P 6650/R 6650, DevSeed · Alquiler P 6650/R 6650, header "1 categorías"); tapping a leaf then opens the sheet "DevSeed · Hogar — Real / Planificado — 6650,00 € / 6650,00 €" with a "Planificado" list of 7 IDENTICAL rows "DevSeed · Alquiler mensual / DevSeed · Nómina — Mensual · Día 1 — −950,00 €" (one recurring rule rendered 7×, no dedup, no months label). Desktop re-check on the Ocio leaf: "Ocio — 279,99 € / 0,00 €" with 3 real rows (Streaming Spotify 11,99; Ropa Zara 250,00; each "Tarjeta de crédito" + "Editar" + "No vinculada a un ciclo de pago" badge) and no planned rows (P 0,00).
- Reachable via: /finance/budget Burbujas → tap a bubble (used: DevSeed · Hogar mobile, Ocio desktop).
- Desktop (screenshots/finance-budget-bubble-transactions-desktop.png): PNG shows the Ocio sheet overlapping the "Orígenes de fondos preferidos" modal (transition artifact). Re-verified live: single clean sheet.
- Mobile (screenshots/finance-budget-bubble-transactions-mobile.png): the 7 identical −950,00 rows dominate the sheet and read as a duplication bug; the drill-in level ("1 categorías" while showing 2 sub-bubbles) is a count that doesn't match what's shown.
- Theming: —
- Console: —

## finance-wealth-goal-create
- Data: "Nueva meta" form (after "+ Añadir meta" → "Metas" type): Nombre (placeholder "Metas"), Pilar financiero Ahorros/Inversiones, Importe objetivo (Ej. 1500), Fecha límite (opcional), Ritmo mensual (opcional, "Sobrescribe la aportación mensual calculada."), Crear.
- Reachable via: /finance/wealth → "+ Añadir meta" → "Metas" (used).
- Desktop (screenshots/finance-wealth-goal-create-desktop.png): PNG shows the "Nueva meta" form overlapping the type sheet (transition artifact). Re-verified content (mobile re-open): single clean form, field set identical to the budget goal form.
- Mobile (screenshots/finance-wealth-goal-create-mobile.png): near-full-screen; fields stack cleanly; no goal exists yet, so the form is the only way in.
- Theming: —
- Console: —

## finance-wealth-goal-type
- Data: "Nueva meta" type sheet: "Tipo de meta" — "Metas", "Fondo de emergencia", "Ahorro para gasto" (disabled, "No hay gastos recurrentes con frecuencia mayor a 1 mes.") + Cerrar.
- Reachable via: /finance/wealth → "+ Añadir meta" (used).
- Desktop (screenshots/finance-wealth-goal-type-desktop.png): clean centered card, 3 option rows (third disabled with its reason inline); nothing unclear.
- Mobile (screenshots/finance-wealth-goal-type-mobile.png): 3 options stacked; the disabled third is tappable-looking until its reason is read.
- Theming: —
- Console: —

## finance-wealth-add-asset
- Data: "Añadir activo" sheet: Nombre del activo (empty), Tipo de activo 7 chips (ETF / Fondo indexado / Acción / Bono / Criptomoneda / Similar a efectivo / Otro), Símbolo (opcional), Proveedor o bróker (opcional), Grupo (opcional) "Ninguno", Crear (disabled).
- Reachable via: /finance/wealth → INVERSIONES → "+ Añadir activo" (used).
- Desktop (screenshots/finance-wealth-add-asset-desktop.png): PNG shows the asset form overlapping the "Añadir grupo" sheet (transition artifact). Re-verified live: single clean form.
- Mobile (screenshots/finance-wealth-add-asset-mobile.png): near-full-screen; the 7 type chips wrap two rows; with the single seeded "TaskF asset" (Otro, 0,00) on the same screen, the form is the only path to add real data.
- Theming: —
- Console: —

## finance-wealth-add-group
- Data: "Añadir grupo" sheet: Nombre del grupo (empty), Grupo (opcional) "Ninguno" (parent group), Crear (disabled).
- Reachable via: /finance/wealth → Configuración tab → INVERSIONES → "+ Añadir grupo" (used).
- Desktop (screenshots/finance-wealth-add-group-desktop.png): small centered 2-field card; the minimalism is fine, though the "Grupo" field inside a "Añadir grupo" form reads redundant.
- Mobile (screenshots/finance-wealth-add-group-mobile.png): centered card (not full-screen); nothing cramped.
- Theming: —
- Console: —

## finance-wealth-emergency-topup
- Data: "Aportar a Ahorro general" sheet: Cuentas de ahorro ("Todas las cuentas de ahorro" / "Cuentas seleccionadas"), Importe a aportar (Ej. 500 + "Máx" button), "Capacidad disponible: 0,00 €", "Este importe quedará reservado para la meta: 1,00 € restante.", Aportar (disabled).
- Reachable via: /finance/wealth → AHORROS "Ahorro general" card → "Aportar" (used).
- Desktop (screenshots/finance-wealth-emergency-topup-desktop.png): clean centered card.
- Mobile (screenshots/finance-wealth-emergency-topup-mobile.png): near-full-screen; same content. Findings: the reserve card is "Ahorro general" (a free savings pool), not the "Fondo de emergencia" that the Configuración priority list and the sheet's own wording imply; "1,00 € restante" references a goal while the card shows OBJETIVO "—"; "Máx" is enabled although "Capacidad disponible: 0,00 €" and Aportar is disabled — the three signals contradict each other.
- Theming: —
- Console: —

## Anomalies (this run)

- `finance-summary-mobile.png` was 0 bytes on disk (prior session died mid-capture,
  STATE.md log 11:2x); re-captured this run (71.938 bytes).
- 6 pre-existing desktop PNGs are mid-transition composites (two surfaces
  overlapping in one image): `finance-summary-desktop` (summary +
  spending-by-hour-store screens), `finance-budget-create-budget-desktop`
  (pillar picker ghosted), `finance-budget-rule-form-desktop` (goal form
  ghosted), `finance-budget-funding-sources-desktop` (Ocio sheet behind),
  `finance-budget-bubble-transactions-desktop` (funding modal behind),
  `finance-wealth-add-asset-desktop` (add-group ghosted). All six targets
  were re-verified live at 1280x800 and render cleanly on their own — the
  composites are capture-timing artifacts (Sheet open/close animations), not
  product bugs. Per instructions, desktop PNGs were not rewritten.
- `finance-spending-by-hour-store-desktop.png` shows "Cargando..." (captured
  before local data settled); re-verified: renders fully after ~4 s.
- `finance-budget-settings` pencil modal is unreachable in the seeded state
  (no budget rows); both its PNGs show the empty Plantillas tab instead.
- `common.empty` raw i18n key rendered in the funding-sources modal
  (Inversiones group, 0 accounts) — on desktop AND mobile.
- Console: 0 errors across the whole session (13 warnings, no error-level).
