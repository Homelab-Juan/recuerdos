# Recuerdos

Recuerdos is a local-first personal tracker built with Expo and React Native.

## Engineering Rules

- SQLite on the device is the source of truth. The UI must render and write
  locally without waiting for auth, network, or sync.
- Keep the dependency chain `screen -> hook -> repository -> SQLite`.
  Repositories must not import from `convex/`.
- Put user-facing strings in both `i18n/es.ts` and `i18n/en.ts`.
- Use `useTheme()` and the existing theme tokens for UI.
- Keep routes thin, domain behavior in `domains/`, reusable UI in `shared/`,
  and backend behavior in `convex/`.
- Enforce authentication and ownership in Convex mutations and use indexed,
  bounded reads.
- Keep code, identifiers, and documentation in English.
- When changing Convex code, run `npx convex codegen` and do not target
  production unless explicitly requested.

## Documentation

- Keep useful implementation notes in the relevant `docs/` area.
- Record meaningful architectural choices as ADRs in `docs/decisions/` and
  update its index.
- Update existing task or project notes when they are directly affected; do
  not create process paperwork for routine changes.
