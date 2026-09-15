# Pass C1 observations — full-visual-audit-2026-09-16

Playwright subagent, 2026-09-15, dev target `joyous-goldfinch-620` at
`localhost:8081`, dev-test login (e2e-dev@recuerdos.local), cupcake theme,
desktop 1280x800 / mobile 390x844.

This pass wrote 17 PNGs: 7 desktop re-captures (see "## Re-captures") plus
10 new workout PNGs (3 screens × 2 viewports + 2 modals × 2 viewports).
Two workout modal targets (day-planner, workout-detail) could not be
captured on web — see those blocks for the actual state and reason.

## workouts
- Data: day strip Tue 1 sept → Tue 22 sept (22 cells, today 15 in the middle, "Día anterior"/"Día siguiente" arrows); "Objetivo diario del mes" card: 8.000 (tappable); steps card: "0 pasos ▽ 16", "Necesarios/día 15.000", "Restante 240.000". NO per-day content on any reachable day: no routine card, no dashed "Día sin rutina asignada" card, no "Cargando…", no workout card — the per-day area is empty for all 22 September days.
- Reachable via: GlobalTabBar "Entreno" → tab "Entreno" (used).
- Desktop (screenshots/workouts-desktop.png): the screen reads as unfinished — below the strip there are only the two goal cards and nothing else for every selectable day; Home claims "Sin rutina asignada" for the same day, but /workouts shows neither the routine card nor the dashed empty-state. Numbers contradict each other on screen: monthly goal 8.000 vs "Necesarios/día 15.000" (Restante 240.000 = 16 days × 15.000).
- Mobile (screenshots/workouts-mobile.png): identical content stacked; strip cells smaller; same empty per-day area; no sections hidden vs desktop.
- Theming: —
- Console: 0 errors (only benign require-cycle warnings).
- Root cause of the empty per-day area (record, no change): `getAssignmentForDay` returns `null` on days without an assignment → `useWorkoutDay.ts:94` maps null→undefined via the dayKey check → `displayContext` (lines 263–267) is `undefined`, never `null` → the dashed "Día sin rutina asignada" card (rendered only for `null`) can never appear. i18n keys exist (`i18n/es.ts:1301–1303`: "Cargando…", "Día sin rutina asignada", "Asignar rutina"); `useWorkoutDay.runtime.test.ts:100` encodes the undefined behavior.

## workouts-timeseries
- Data: "Comparativa por tipo de actividad" table, 4 rows: Carrera 08/24/2026 (FC media 145 / máx 156 / 2,228 kJ / 25 samples), Entrenamiento de Fuerza Tradicional 08/17 (126 / 136 / 1,747 kJ), Pilates 08/10 (103 / 115 / 1,190 kJ), Yoga 08/03 (95 / 103 / 979 kJ); 4 workout cards each with a heart-rate chart and an energy chart (25 samples each, e.g. Carrera 133–156 lpm 17:00–17:33, energy 85–93 kJ). All 4 sessions are from August 2026 — the only month with workout data.
- Reachable via: sub-nav "Series" button (used).
- Desktop (screenshots/workouts-timeseries-desktop.png): fully rendered — comparison table up top, 4 cards stacked below; charts have real min/max labels and time ranges; no placeholders or loading states.
- Mobile (screenshots/workouts-timeseries-mobile.png): same content stacked; table compresses to fit; charts scale; nothing clipped.
- Theming: —
- Console: 0 errors.

## workouts-plan-vs-actual
- Data: "Mapa anual" grid with a single month row (Aug 2026, 31 day cells): planned on 3, 5, 10, 12, 17, 19, 24, 26 (all "DevSeed · Fuerza casa"); trained on 3, 10, 17, 24, 26 (volumen 2.588 each); legend with 4 states (Planificado / Entrenado / Planificado y entrenado / Sin actividad); summary "Días planificados: 8 · Entrenados: 5 · Ambos: 5". "Actividad real por día" table: 5 rows (08/03, 08/10, 08/17, 08/24, 08/26), all volumen 2.588.
- Reachable via: sub-nav "Plan vs real" button (used).
- Desktop (screenshots/workouts-plan-vs-actual-desktop.png): the "annual" map shows only the one month that has data — the rest of the year is simply absent rather than shown empty; both tables render fully. ANOMALY vs the pass-a inventory, which recorded this screen as three "Sin actividad" empty states — seed state has since gained August plan + training data.
- Mobile (screenshots/workouts-plan-vs-actual-mobile.png): 31 day cells per row get cramped but stay legible; both tables stack; nothing hidden vs desktop.
- Theming: —
- Console: 0 errors.

## workouts-day-planner
- Data: NOT CAPTURED.
- Reachable via: intended trigger per ROUTE_INVENTORY = tap the routine context card on /workouts, which renders only on days that have a routine assignment. The only month with assignments is Aug 2026 (per plan-vs-actual above), and the day strip cannot reach August on web: the window is fixed at 1–22 sep; prepending older dates (`DayStripDatePicker.tsx:90–131`) requires `userScrolledRef` — set only by `onScrollBeginDrag` (line 194) — but react-native-web never fires `onScrollBeginDrag` (no call site anywhere in `dist`; `ScrollViewBase` wires only native `onScroll`), so the gate at line 129 (`userScrolledRef && first <= 2`) can never pass on web. The "Día anterior / Día siguiente" arrows only scroll the window (`scrollToIndex`, lines 164–172) and never change the selected day (verified: 19 clicks → no selection change, no `day_open_latency` telemetry). Synthetic touch/wheel/mouse-drag gestures could not trigger the prepend either.
- Desktop: not captured — actual state on the closest reachable days (any September day): strip + goal card + steps card only; per-day area completely empty (see `## workouts`; the null→undefined `displayContext` quirk also suppresses the dashed empty state).
- Mobile: not captured — same reason.
- Theming: —
- Console: —

## workouts-workout-detail
- Data: NOT CAPTURED.
- Reachable via: intended trigger per ROUTE_INVENTORY = tap a workout card on /workouts, which renders only on days with a logged workout. All logged workouts are Aug 3, 10, 17, 24, 26 (volumen 2.588; Aug 26 is the only day with BOTH plan and training); the day strip cannot reach August on web for the same reason as `## workouts-day-planner` (dead `onScrollBeginDrag` prepend gate; arrows scroll only, never select).
- Desktop: not captured — actual state on the closest reachable days (any September day): no workout card exists to tap; per-day area completely empty.
- Mobile: not captured — same reason.
- Theming: —
- Console: —

## workouts-create-routine
- Data: modal "Nueva rutina": single name textbox (placeholder "Ej. Push A, Piernas, Full Body..."), close (X), "Crear rutina" button (disabled until a name is typed).
- Reachable via: Rutinas tab → tap the selected-routine card ("DevSeed · Fuerza casa") → "Selecciona una rutina" sheet → "Nueva rutina" footer action (used). Note: ROUTE_INVENTORY described the trigger as a "'+' in the rail" — the actual affordance is the sheet footer action; no visible "+" exists.
- Desktop (screenshots/workouts-create-routine-desktop.png): small centered card — one input and one disabled CTA; the selector sheet underneath is still visible.
- Mobile (screenshots/workouts-create-routine-mobile.png): bottom sheet; single input; fits comfortably; no clipping.
- Theming: —
- Console: 0 errors.

## workouts-edit-exercise
- Data: modal "Editar": prefilled name "DevSeed · Zancada", series/reps inputs (3 / 10), switch "Registrar izq. y der. por separado" (checked for this exercise), "Notas (opcional)" input, "Guardar" button.
- Reachable via: Rutinas tab → "Editar" on the first exercise row (used).
- Desktop (screenshots/workouts-edit-exercise-desktop.png): centered card prefilled with the exercise's current values; sets/reps pair side by side; no placeholders on an already-saved exercise.
- Mobile (screenshots/workouts-edit-exercise-mobile.png): bottom sheet; fields stack; switch tappable; nothing cramped.
- Theming: —
- Console: 0 errors.

## Re-captures
All 7 re-captured desktop screens re-rendered cleanly (no loading states,
no console errors). One line each, with deltas vs the pass-a inventory:

- `finance-summary-desktop.png` — clean, fully rendered. ANOMALY: now shows 4 months of data (sep–jun 2026) where the pass-a inventory recorded an empty state.
- `finance-budget-create-budget-desktop.png` — clean; "Crear presupuesto" sheet (Configuración tab) with name prefilled "Mi presupuesto".
- `finance-budget-rule-form-desktop.png` — clean; rule form opens directly after selecting pillar "Gastos" in the picker — no intermediate type-picker step (Contraste with the pass-a two-step capture).
- `finance-budget-funding-sources-desktop.png` — clean; "Orígenes de fondos preferidos" sheet (+ "Restablecer orden por defecto") from the "Fondos por cuenta" view.
- `finance-budget-bubble-transactions-desktop.png` — clean; tapping the leaf bubble "DevSeed · Alquiler" opens a transactions sheet with 7 identical planned rows (−950,00 €, "Mensual · Día 1" each = 6.650,00 €); aggregate bubbles instead drill into a child level.
- `finance-wealth-add-asset-desktop.png` — clean; "Añadir activo" sheet from INVERSIONES (type chips ETF/Index/Stock/Bond/Crypto/Cash/Otro).
- `finance-spending-by-hour-store-desktop.png` — clean; full table: "21 de 33 movimientos tienen hora. 14 de 33 tienen tienda." — Por hora (9 rows) + Por tienda (5 rows).
