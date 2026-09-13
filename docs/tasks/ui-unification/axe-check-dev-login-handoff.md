# Handoff: axe-check.mjs + dev test login (for the ui-unification next session)

Master now contains the dev-only test login (`a399bfef`, branch
`test-infra/dev-auth-login`, note in `docs/tasks/test-infra-dev-auth-login.md`).
**Rebase the ui-unification branch onto the new master first** — then apply
all three axe-check.mjs changes below **together in one commit** (not
piecemeal), since each one changes what the others can assume:

1. **Settle detection** (already requested, details with the queued work):
   deterministic DOM-stable wait before auditing, not the fixed `--settle`
   timeout. Land the already-agreed shape; don't reinvent it here.
2. **storageState write-back after each run.** After the audit (post-settle,
   while the context is still open), persist the refreshed/rotated session:
   `await context.storageState({ path: AUTH_FILE });`
   Same as `tests/auth.setup.ts` already does on its reuse path — this is
   what stops a long-running batch hitting the ~1h JWT TTL wall.
3. **Log in via the dev test account instead of relying on OAuth-derived
   storageState.** Reference implementation: `tryDevTestLogin` in
   `tests/auth.setup.ts`. Concretely: goto `/auth/signin`, click
   `page.getByTestId('dev-test-sign-in-button')` (rendered only in dev
   builds), wait for return to the app origin outside `/auth/*`, wait for
   the verified-session signal (JWT + fresh `local-session-scope`
   generation — reuse `waitForAuthOutcome`-style logic, no fixed sleep),
   then write back storageState. Real Convex JWT, guarded routes run
   unchanged. If the button is absent (prod build), fall back to the saved
   state with a clear warning — never to a fake session.

After that one commit, **re-run the full re-verification that was already
queued**: the 7 original zero-violation routes (`/`, `/finance`,
`/workouts`, `/health`, `/settings/user`, `/finance/budget`,
`/finance/recurrentes`) **plus** the new 07/08/09 views.

Backend note: the Password provider is registered only on the **dev**
Convex deployment (`AUTH_DEV_TEST_LOGIN_ENABLED=1` on `dev:joyous-goldfinch-620`;
verified absent from prod `prod:mild-echidna-341`), and production bundles
provably contain no dev-login path — so axe-check must run against a dev
build (`expo start`, `__DEV__`), as it already does.
