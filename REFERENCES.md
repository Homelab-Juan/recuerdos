# References

Authoritative sources for architecture decisions and external package/API
claims in this repository. **Access/verification date for all entries:
2026-12-12** (bootstrap/slice verification), package versions re-verified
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
