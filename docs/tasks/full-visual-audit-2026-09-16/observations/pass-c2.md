# Pass C2 observations — full-visual-audit-2026-09-16

Playwright subagent, 2026-09-15, dev target `joyous-goldfinch-620` at
`localhost:8081`, dev-test login (e2e-dev@recuerdos.local), cupcake theme,
desktop 1280x800 / mobile 390x844. All 12 targets captured (24 PNGs), no
skips. Captures ended with the sign-out flow; the shared Playwright session
is now SIGNED OUT (see `## Sign-out`).

## health
- Data: Resumen tab: HOY 92.3 kg (▽ 0.7 kg, "Editar"), Progreso 0.0% (95.2 kg → 80.0 kg); Calorías 0 (Restantes hoy 2,400 / Restantes semana 16,800); Peso card (Objetivo 80.0 kg, Quedan 12.3 kg, Próxima dosis "--" Mounjaro, Fecha estimada 03/06/2027); Tendencia de peso chart (05/06–14/09, 92.3–95.2 kg, axis 92–97 kg, last 92.3, "Todo"/"Último mes" buttons). Historial tab: filters Peso (active)/Mediciones/Constantes/Inyecciones + 6 weight rows — Sep 14 "Task H verification" 92.3, Aug 24 93, Aug 07 93.6, Jul 17 94.1, Jun 26 94.8, Jun 05 95.2 — each with Editar/Eliminar. Configuración tab: Peso actual 92.3, calorías 2400, Objetivo 80, Medicación chips (Mounjaro pressed, Ozempic/Wegovy/Zepbound/Semaglutide/Tirzepatide/Ninguno), all 8 "Mediciones a seguir" toggles pressed, weekly loss 0.5.
- Reachable via: GlobalTabBar "Salud" (button present in the nav bar on every screen; navigated by URL for the capture).
- Desktop (screenshots/health-desktop.png): three-card row (Hoy/Progreso, Calorías, Peso) + full-width chart; "Próxima dosis" shows "--" next to "Mounjaro" while "Fecha estimada" is a concrete date — the dash reads as missing data inside an otherwise populated card.
- Mobile (screenshots/health-mobile.png): identical content stacked; chart full-width; nothing clipped; FAB "Acciones rápidas" above the bottom nav.
- Theming: —
- Console: 0 errors.

## health-trends
- Data: header + note "Los pasos de prueba se repiten y 32 de 34 registros son de abril de 2026; las tendencias fuera de ese periodo son escasas y no se interpolan."; series: Pasos 11,230 (12 registros, min 4,760, 02/06–24/08), Peso 95.2 kg (6, 92.3–95.2, 05/06–14/09), Calorías 2,410 (22, 2,350–2,410, 10/08–17/08), Mediciones (Diastólica 79 mmHg ×1 14/09, Sistólica 121 mmHg ×1 14/09, Grasa corporal 24.5% ×23 05/06–14/09, Valor de glucemia 98 mg/dL ×1 14/09, Cadera 104 cm ×22 05/06–07/08, Cintura 94 cm ×23 05/06–14/09); Medicación table: 09/14/2026 "mounjaro" 5 mg zona "stomach"; 08/03/2026 "DevSeed · TestMed" 0.5 mg zona "abdomen".
- Reachable via: health chip "Tendencias de salud" (chip present in the /health chip bar; navigated by URL for the capture).
- Desktop (screenshots/health-trends-desktop.png, full page): all five sections populated; the header note contradicts the data below it (claims "32 de 34 registros son de abril de 2026" while the steps chart shows 12 records spanning 02/06–24/08); the Medicación table shows raw English zone values ("stomach", "abdomen") and lowercase "mounjaro" — untranslated enum values while the injection form uses Spanish chips (Estómago/Brazo/Muslo/Otro).
- Mobile (screenshots/health-trends-mobile.png, full page): same sections stacked; single-measurement series (Diastólica/Sistólica/Glucemia) render one-point charts that look like flat lines with a min=max value; table fits.
- Theming: —
- Console: 0 errors. Note: on first paint all five sections briefly show "Este tipo de registro no está configurado" before local data loads (~2 s) — a transient state that could be mistaken for a real empty state.

## health-goal-history
- Data: header + note "Los pasos de prueba se repiten y la mayoría de registros son de abril de 2026; la comparación fuera de ese periodo es escasa y no se interpola."; "Metas frente a pasos reales" chart: 12 samples (4,760–11,230 pasos) and 3 metas (7,000–9,000), 02/06–24/08; "Cambios de meta": "Meta diaria por defecto: 8,000 pasos" + table 2026-06 → 7,000 (Establecida 09/14/2026), 2026-07 → 8,000 (09/14/2026), 2026-08 → 9,000 (09/14/2026) — matches the inventory (12 samples, 3 goal changes).
- Reachable via: health chip "Metas de pasos" (chip present; navigated by URL for the capture).
- Desktop (screenshots/health-goal-history-desktop.png, full page): the three goal changes all carry the same "Establecida" date (seed artifact — three different months established in one second of the seed run); the note again claims April-2026 data while the chart range is June–August.
- Mobile (screenshots/health-goal-history-mobile.png, full page): chart + 3-row table stack cleanly; no clipping.
- Theming: —
- Console: 0 errors.

## hogar
- Data: placeholder only — "Próximamente" + "Mascotas, Quehaceres, Despensa". Confirmed intentional (matches inventory).
- Reachable via: GlobalTabBar "Hogar" (button present; navigated by URL for the capture).
- Desktop (screenshots/hogar-desktop.png): two centered lines on an otherwise empty page; the "Hogar" tab in the bottom nav is highlighted.
- Mobile (screenshots/hogar-mobile.png): same, centered; nothing else on the screen.
- Theming: —
- Console: 0 errors.

## social
- Data: NO app content — RouteErrorBoundary alert: "Algo salió mal en Social" / "Algo salió mal. Inténtalo de nuevo." / "Reintentar" button; plus a dev-only error badge "! [CONVEX Q(social/friendships:listFriends" (truncated query name, not localized).
- Reachable via: Header "Abrir social" (👥) button (present in the banner on every screen; navigated by URL for the capture).
- Desktop (screenshots/social-desktop.png): the error alert is the entire page; no social UI is reachable on dev.
- Mobile (screenshots/social-mobile.png): identical alert, full-width; the dev error badge sits below.
- Theming: —
- Console: 2 errors (both viewports): `[CONVEX Q(social/friendships:listFriends)] [Request ID: e1006943df5b5f3f / 185629b5c97b3c3c] Server Error — Uncaught Error: This query or mutation function ran multiple paginated queries. Convex only supports a single paginated query in each function.` at `convex/social/friendships.ts:62` (via `convex/shared/paginate.ts:63 collectAllPaginated`), thrown in `useSocialHub`/`SocialHubScreen`, caught by RouteErrorBoundary ("Route render error: ..."). Pre-existing stale-build finding confirmed on 2026-09-15; not fixed in this pass (per instructions).

## settings-user
- Data: General tab: sync status "2 conflictos" + "Última descarga: 9/14/2026, 1:05:48 PM"; user card RD "Hola Recuerdos Dev Test" / e2e-dev@recuerdos.local; Tema: "Cupcake Activo" / "Serene Pulse"; Ingesta Externa de Datos: secret `rcd_4c148309…` rendered in full plain text with "No compartas este secreto" warning + Copiar/Regenerar; Base de datos local: "Exportar base de datos"; Registros de sincronización: filters Solo errores / 24 h (pressed) / 7 días / Todo, "Filtrar por ciclo" textbox, ~20 recent cycles (watermark/manual/interval, all "ok", 1:49 PM–2:11 PM — activity from today's audit runs), "Exportar registros"; "Cerrar sesión" at the bottom. Modelos de IA tab present (panel not expanded).
- Reachable via: Header avatar "Abrir perfil" (present in the banner; navigated by URL for the capture).
- Desktop (screenshots/settings-user-desktop.png): single column; the plain-text ingestion secret is readable in the DOM/screenshot with a one-click Copiar next to it; the second theme is labeled "Serene Pulse" in the UI while docs/theming.md call it "modern" (label drift).
- Mobile (screenshots/settings-user-mobile.png): same sections stacked; sync-log list is long but scrollable; nothing clipped.
- Theming: —
- Console: 0 errors.

## health-action-picker
- Data: sheet "Acciones rápidas" with 6 tiles — Peso, Medidas, Dosis, Efectos, Tensión, Azúcar — and a Cerrar button. (Matches inventory: weight, measurements, injection, side-effects, blood pressure, glucose.)
- Reachable via: "Acciones rápidas" FAB on /health (used — clicked the FAB).
- Desktop (screenshots/health-action-picker-desktop.png): centered ≤560 card, 3×2 tile grid, tiles are bare labeled cards.
- Mobile (screenshots/health-action-picker-mobile.png): near-full-screen centered card; same 3×2 grid; generous tap targets.
- Theming: —
- Console: 0 errors.

## health-log-weight
- Data: "Registrar peso": Fecha 09/15/2026 (date picker), "Peso actual" (placeholder 0), "Nota opcional"; Guardar.
- Reachable via: "Peso" tile in the action picker (used).
- Desktop (screenshots/health-log-weight-desktop.png): small centered card, 3 fields; Guardar enabled even with weight empty (0 placeholder) — no visible validation gate.
- Mobile (screenshots/health-log-weight-mobile.png): near-full-screen sheet; fields stacked; no clipping.
- Theming: —
- Console: 0 errors.

## health-log-measurements
- Data: "Registrar mediciones": Fecha 09/15/2026; 8 measurement fields — Grasa corporal, Brazos, Cintura, Pantorrillas, Cadera, Pecho, Cuello, Muslos — all "--" placeholders; "Nota opcional"; Guardar.
- Reachable via: "Medidas" tile in the action picker (used).
- Desktop (screenshots/health-log-measurements-desktop.png): centered card with 8 stacked inputs (taller than the weight form); all values empty.
- Mobile (screenshots/health-log-measurements-mobile.png): near-full-screen sheet; 8 fields stack and scroll; nothing clipped.
- Theming: —
- Console: 0 errors.

## health-log-injection
- Data: "Registrar inyección": Fecha 09/15/2026; "Dosis (mg)" pre-filled 5; "Zona de inyección" chips — Estómago (pressed), Brazo, Muslo, Otro; Guardar. No medication field — the configured medication (Mounjaro) is implicit.
- Reachable via: "Dosis" tile in the action picker (used — tile was visible; not skipped).
- Desktop (screenshots/health-log-injection-desktop.png): compact centered card; dose pre-filled from the current medication config.
- Mobile (screenshots/health-log-injection-mobile.png): near-full-screen sheet; zone chips in a row; no clipping.
- Theming: —
- Console: 0 errors.

## health-injection-day
- Data: "Efectos del día D1": side-effect chips — Náusea, Fatiga, Dolor de cabeza, Estreñimiento, Diarrea, Hinchazón, Ninguno; "Nota opcional"; Guardar.
- Reachable via: /health → Historial tab → "Inyecciones" filter → Mounjaro cycle card (Sep 14, 2026, DOSIS 5 mg, "CICLOS DE INYECCIÓN 7") → tap D1 (used). Active cycle exists (not skipped). The same filter also shows a second card: Aug 03, 2026 "medication.DevSeed · TestMed" 0.5 mg with its own D1–D7 row — the label leaks the raw i18n key prefix `medication.` (untranslated).
- Desktop (screenshots/health-injection-day-desktop.png): small centered card, 7 chips + note.
- Mobile (screenshots/health-injection-day-mobile.png): near-full-screen sheet; chips wrap to two rows; no clipping.
- Theming: —
- Console: 0 errors.

## auth-signin
- Data: "Entrar" heading + 3 buttons: "Entrar con GitHub", "Entrar con Google", "Entrar como cuenta de prueba" (the dev test-login button, `testID dev-test-sign-in-button`, rendered because this is a `__DEV__` build).
- Reachable via: sign-out redirect (used — `/auth/signout` lands here); also `ProtectedRoute` redirect for unauthenticated visits. PublicOnlyRoute bounces authenticated users to `/`.
- Desktop (screenshots/auth-signin-desktop.png): small centered card, 3 stacked buttons; the test-login button is visually indistinguishable from the OAuth buttons (same style, no "dev" marker).
- Mobile (screenshots/auth-signin-mobile.png): centered card, 3 stacked buttons; nothing clipped.
- Theming: —
- Console: 0 errors.

## Sign-out
- Navigated to `http://localhost:8081/auth/signout` (last action of the walk). The route signs out on render and redirects — the page left the transient signout state and landed on `/auth/signin` (title "Entrar"), where the dev test-login button "Entrar como cuenta de prueba" is present alongside the GitHub/Google buttons. No screenshot was taken of the transient signout page (per plan).
- **The shared Playwright MCP session is now SIGNED OUT** and was intentionally left that way (no re-login). Re-auth for any later pass: navigate to `/auth/signin` and click the dev test-login button (dev builds only; real Convex-verified session).
