# Task: risk-01 — Add ESLint rule for lib/ → convex/ imports

## Status
pending

## Scope
Add an ESLint rule that prevents `lib/repositories/` and `lib/` files from importing from `convex/`. This catches future violations of the repository boundary. The existing `eslint-rules/no-cross-domain.js` only covers domain-to-domain violations.

## Preconditions
- None (can run anytime)

## Steps
1. Read `eslint-rules/no-cross-domain.js` to understand the existing pattern.
2. Create a new rule (or extend the existing one) that flags any `import ... from 'convex/...'` or `import ... from '@/convex/...'` in files under `lib/`.
3. Add the rule to `.eslintrc.js` or the eslint config.
4. Run `npm run lint` to verify no new violations (the 2 existing violations in budgetEngine.ts should be fixed by p3-01).

## Verification
- ESLint rule exists and catches `lib/` → `convex/` imports
- `npm run lint` passes (after P3 fixes the existing violations)

## Done when
- Rule is in place
- Lint passes
