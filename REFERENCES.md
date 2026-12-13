# References

Authoritative sources for architecture decisions and external package/API
claims in this repository. **Access/verification date: 2026-12-12**
(bootstrap/slice verification; §§1–4), **2026-12-13** (§5 kitchen
research, M10.2), package versions re-verified
against lockfiles at M4 (2026-12-12). Prefer these over memory or blog
posts; re-verify before upgrading any of them (AGENTS.md §3).

## 1. Project sources (in-repo evidence)

| Source | What it proves |
|---|---|
| [`docs/poc/slice2-tanstack-report.md`](docs/poc/slice2-tanstack-report.md) | Slice-2 PoC results, package pins, refetch-deadlock and leader-local findings, iOS not-tested statement |
| [`docs/poc/slice3-sqlite-report.md`](docs/poc/slice3-sqlite-report.md) | modernc.org/sqlite + goose + libc pin set, WAL/FK/timeout policy, cross-build and Litestream demonstrator results |
| [`docs/decisions/0001-bootstrap-scope-and-documentation-gap.md`](docs/decisions/0001-bootstrap-scope-and-documentation-gap.md) | Doc-gap evidence, verified TanStack package names, on-demand syncMode caveat |
| `web/package.json`, `web/package-lock.json` | Exact web versions: `@tanstack/db`/`react-db`/`browser-db-sqlite-persistence` 1.0.0-rc.1.8, `@tanstack/query-db-collection` 1.5.4, `@tanstack/query-core` 5.108.7, `@tanstack/offline-transactions` 1.2.1, `@journeyapps/wa-sqlite` 1.4.1, `@mantine/*` 9.9.1, `react` 19.3.1, `vite` 8.4.2, `typescript` 5.9.3, `@playwright/test` 1.66.0 |
| `server/go.mod`, `server/go.sum` | Exact Go versions: `modernc.org/sqlite` v1.64.0, `modernc.org/libc` v1.80.2 (see slice-3 pin note), `github.com/pressly/goose/v3` v3.30.2, module `recuerdos`, Go 1.27 |
| `server/internal/api/openapi.yaml` | The implemented API contract (health/readyz, M6 auth/household, PoC notes dev-only) |

## 2. Official external documentation

| Topic | Source |
|---|---|
| TanStack DB — SQLite persistence guide (OPFS, `persistedCollectionOptions`, on-demand caveat, coordinator) | https://tanstack.com/db/latest/docs/framework/react/guides/sqlite-persistence |
| TanStack DB — Offline Transactions guide (executor, outbox, leader election) | https://tanstack.com/db/latest/docs/framework/react/guides/offline-transactions |
| TanStack Query DB Collection adapter (`queryCollectionOptions`) | https://tanstack.com/db/latest/docs/framework/react/implementation/query-collection |
| npm registry metadata (package existence/versions/peers — e.g. no `@tanstack/query-collection-adapter`; wa-sqlite `^1.4.1` peer) | https://registry.npmjs.org/ |
| wa-sqlite (OPFS VFS) | https://github.com/journeyapps/wa-sqlite |
| modernc.org/sqlite (pure-Go driver) | https://pkg.go.dev/modernc.org/sqlite |
| Goose migrations | https://github.com/pressly/goose |
| Litestream (SQLite WAL replication) | https://litestream.io/ and https://github.com/benbjohnson/litestream (PoC binary v0.5.20, official GitHub release) |
| Mantine components/theme | https://mantine.dev/ |
| Vite (PWA build/dev) | https://vite.dev/ |
| OWASP Cheat Sheet Series — Authentication, Session Management, CSRF Prevention, Password Storage (Argon2id parameters, cookie/CSRF guidance) | https://cheatsheetseries.owasp.org/ |
| RFC 6265bis / MDN HTTP Cookies (Secure/HttpOnly/SameSite semantics) | https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Cookies |
| MDN — Origin Private File System (OPFS) | https://developer.mozilla.org/en-US/docs/Web/API/File_System_API/Origin_private_file_system |
| MDN — Service Worker / Cache API (precache, navigation fallback) | https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API |
| W3C Web Authentication (WebAuthn) — future passkey evaluation | https://www.w3.org/TR/webauthn-2/ |
| ISO 4217 (currency codes) / IANA tz database (timezone identifiers) | https://www.iso.org/iso-4217-currency-codes.html · https://www.iana.org/time-zones |
| UCUM (health unit codes, proposed canonical system) | https://ucum.org/ |
| Kubernetes — StatefulSets, persistent volumes (single-replica stateful deployment) | https://kubernetes.io/docs/concepts/workloads/controllers/statefulset/ · https://kubernetes.io/docs/concepts/storage/ |
| OpenAPI Specification 3.1 | https://spec.openapis.org/oas/v3.1.0 |

## 3. Claim-to-source map (high-risk claims)

| Claim used in specs | Source |
|---|---|
| `@tanstack/query-db-collection` is the adapter; `@tanstack/query-collection-adapter` does not exist on npm | npm registry + TanStack DB docs (ADR 0001; slice-2 report) |
| wa-sqlite pinned 1.4.1 per `^1.4.1` peer of persistence package rc.1.8 (latest 2.0.11 incompatible) | npm peer metadata (ADR 0001) |
| `syncMode: 'on-demand'` is "not yet a certified offline snapshot" | Official TanStack DB SQLite-persistence docs quoted in ADR 0001 |
| Collection coordinator ≠ outbox leader election | Official TanStack DB docs (ADR 0001) |
| sqlite+libc+goose pin set (libc v1.80.1 breaks goose under Go 1.27) | Slice-3 build evidence (slice-3 report) |
| CSP needs `'wasm-unsafe-eval'` for wa-sqlite | Observed PoC failure + fix (slice-2 report, `server.go`) |

## 4. Sources deliberately not used

Old Recuerdos code/data (clean rebuild, AGENTS.md §2.1), third-party
tutorials for RC APIs (installed `.d.ts` files are the API truth), and any
GMVoice internal documentation (does not exist in this repo; INTEGRATIONS
requires inspecting GMVoice itself at Milestone 8).

## 5. Kitchen external systems (M10.2 research, verified 2026-12-13 — deferred future exploration per M10.2.1)

Retained as historical/future-reference sources only: Kitchen,
Grocy, Mealie and Cookidoo are not near-term scope (M10.2.1), which
does not permanently exclude Kitchen. Nothing below authorizes an
active adapter, milestone or AI scope.

| Topic | Source | Confidence / license |
|---|---|---|
| Grocy product + API spec (`grocy.openapi.json`, Swagger `/api`, releases) | https://grocy.info · https://github.com/grocy/grocy | High (spec enumerated) · MIT |
| Mealie docs + demo OpenAPI (`/docs`, API-token usage) | https://mealie.io · https://demo.mealie.io/docs · https://github.com/mealie-recipes/mealie | High (spec enumerated) · AGPL-3.0 (API use only) |
| Cookidoo official membership / Created Recipes import / ES site | https://cookidoo.thermomix.com/foundation/en-US/membership · https://cookidoo.thermomix.com/foundation/en-US/articles/learn-about-importing-recipes · https://cookidoo.es/foundation/es-ES | High (UI feature; **no public API**) |
| Cookidoo en-US Terms of Service (§§1.1/1.3/3.4 quoted in discovery §6.4) | https://cookidoo.thermomix.com/consent/web/documents/en-US/latest/tos | High (en-US text); ES terms **not verified** (U-62) |
| miaucl/cookidoo-api (Python, OAuth2 PKCE, HA-backed) + releases/changelog | https://github.com/miaucl/cookidoo-api | High (code inspected) · MIT |
| DouweM/cookidoo (Python mobile-gateway SDK claim) | https://github.com/DouweM/cookidoo | Low (README only) · MIT |
| recode-software/cookidoo-api (TS custom-recipes client) | https://github.com/recode-software/cookidoo-api | Med · MIT |
| Home Assistant Cookidoo integration (installs, entities) | https://www.home-assistant.io/integrations/cookidoo | High (existence only; not Vorwerk endorsement) |

Claim-to-source additions (M10.2): Grocy API-key auth + unversioned
spec → fetched `grocy.openapi.json` `info`/`securitySchemes`; Mealie
long-lived tokens inheriting user permissions → official API-usage
docs; Cookidoo auth breakage 2026 (password grant disabled → PKCE
public client) → miaucl releases 0.17.1/0.18.0 + PyPI history;
Cookidoo catalogue-download prohibition → en-US TOS §1.3.6 fetched
text; Spain price/TOS mirror → **unverified, deliberately not asserted**
(U-62). No live authenticated request was made for any system.
