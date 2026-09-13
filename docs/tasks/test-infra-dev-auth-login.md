# Dev-only test login — approach note (branch `test-infra/dev-auth-login`)

- Approach: Convex Auth `Password` provider added *alongside* GitHub/Google in
  `convex/auth.ts` (providers array supports mixing OAuth + credentials; shared
  session/JWT issuance, same `api.users.viewer` verification, same guarded
  routes). No `verify`/`reset` options, so no email sending. Rejected: Anonymous
  (random user per login, not a fixed account) and any fake/skipped session
  (guarded-route code must actually run).
- Fixed test account `e2e-dev@recuerdos.local`; first login creates it via the
  `signUp` flow (Scrypt hash server-side), later logins use `signIn`.
- Prod exclusion is two-layer: client references live only behind the
  build-time `__DEV__` flag via `require()` (never a static import), AND
  `metro.config.js` maps `@/lib/auth/devTestLogin` to
  `devTestLogin.prod-stub.ts` when `NODE_ENV=production`, so the email,
  password, and password-sign-in call are provably absent from prod bundles
  (verified by grepping `expo export` output). Server registers the provider
  only when `AUTH_DEV_TEST_LOGIN_ENABLED=1` (dev deployment only, never prod).
- OAuth untouched: `useSignIn`, `providers.ts`, and the GitHub/Google buttons
  are byte-identical; the Password flow reuses the same `useAuthActions`.
- Playwright `tests/auth.setup.ts` clicks the dev-only button
  (`dev-test-sign-in-button`), waits for the app's own verified-session signal
  (fresh `local-session-scope` generation + JWT, no fixed sleep), then
  re-persists `storageState` — the same write-back the reuse path already does,
  which is what a long batch needs against the ~1h JWT TTL.
- `scripts/axe-check.mjs` (lives on the ui-unification branch, not here) needs
  the same one-liner after its settle wait to stop hitting that TTL wall:
  `await context.storageState({ path: AUTH_FILE });`
