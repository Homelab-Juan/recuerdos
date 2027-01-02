# Chart

Stack: React 19 + TypeScript + Vite PWA, Mantine 9, TanStack DB + Query; Go API behind it
Platforms: Web PWA (desktop and mobile), portable to the native iOS client
Visits: on

## Top tasks
1. Check what the household can spend and log a transaction — Finance → Summary
2. Review weight and body-composition history — Health → Summary / Trends
3. See the current training plan, body map, and coach proposals — Training → Summary / Coach

## Users and context
One household (two members) checking money at a desk or on the sofa, recording weigh-ins after the scale syncs, and following training sessions one-handed on a phone.

## Brand
- Color: warm paper background (#F6F5F1 light, #121416 dark), warm ink text (#17191B / #ECEAE4), finance green-teal (#0E7A5F / #5FD4B8) and health clay (#B84A33 / #F29B8B) from web/src/theme.ts; training gets its own ochre accent.
- Type: system sans for UI; no brand typeface yet. Serif display stack (system serif, no new dependency) is adopted for headings and figures.
- Keep: the three-domain registry and section routes; offline/truthfulness contract; test ids and shell geometry contracts; privacy rules.
- Style: none (existing warm-paper system, refined into a household ledger/almanac)

## Accepted
- status-dot: retained beside the API status text pill because the label always states the state in words; dot is redundant, not sole signal.

## Off limits
- Business logic, offline outbox, sync, privacy scoping, API contracts.
- Existing data-testids, route paths, and e2e-asserted copy strings.
- No new runtime dependencies.
