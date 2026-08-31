# Convex CLI ops & deployment

## Dev DB queries

> **`npx convex dev` is always running in the background.** It watches for
> changes to `convex/` files and automatically deploys them to the dev
> deployment. You do **not** need to run any deploy command manually during
> development.
>
> **After every change to a Convex file:** run `npx convex codegen` to regenerate
> `convex/_generated/` types so the frontend `api.*` references stay in sync.

Query the dev deployment from CLI (useful for debugging sync issues):

```bash
# Inline query (no auth needed — runs as admin):
npx convex run --inline-query '
  const txs = await ctx.db.query("finance_transactions").take(20);
  return txs.length;
'

# Check sync state for a user:
npx convex run --inline-query '
  const userId = "k17ed979pchh074bpyya7rwpsh8199cb";
  const watermark = await ctx.db.query("sync_watermarks")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .first();
  return watermark;
'

# Test getChangesSince pagination:
npx convex run --deployment dev 'sync/index:getChangesSince' '{"since": 0, "batchSize": 50}'
```

Key facts:
- **Dev deployment**: `joyous-goldfinch-620` (set via `CONVEX_DEPLOYMENT=dev:joyous-goldfinch-620` in `.env.local`)
- **Prod deployment**: `mild-echidna-341` (via `.env.prod`). **Never deploy to prod by accident.**

## Production Safety

Accidentally running a mutation on prod can corrupt real user data. Follow these
rules strictly when using `npx convex run` outside of normal dev work.

### Defaults

- `npx convex run` (bare) targets **dev** (your personal dev deployment)
- `npx convex run --prod` or `npx convex run --deployment prod` targets **prod**
- `npx convex deploy` targets **prod** and has **no `--deployment` flag**
- `npx convex dev` targets dev (always running, always syncing)

**To run against prod, you must pass `--prod` or `--deployment prod` explicitly.**

### Determining which deployment a `npx convex run` hits

| Command | Targets |
|---------|---------|
| `npx convex run` (bare) | dev |
| `npx convex run --deployment dev` | dev |
| `npx convex run --deployment prod` | prod |
| `npx convex run --prod` | prod |
| `npx convex dev` (auto-sync) | dev (per `.env.local`) |
| `npx convex deploy` | prod (no `--deployment` flag exists) |
| `npx convex deploy --env-file .env.prod` | prod (via env file) |

When in doubt, run a harmless inline query first:
```bash
npx convex run --inline-query 'return "checking which deployment"'
```

## Web & Deployment

- The web build is a static SPA (`app.json` has `"web": { "output": "static" }`) shipped via `nginx` in a container.
- Container: `Dockerfile` (multi-stage, non-root, port 8080, `/healthz` for probes).
- Helm chart: `helm/recuerdos-web/`. Uses **Gateway API** (`gateway.networking.k8s.io/v1` HTTPRoute). No deprecated `Ingress` resources.
- Env profiles: `.env.dev` / `.env.prod` (gitignored, live on the developer's machine) drive the Convex URL baked into the image. `scripts/local-build.sh --env=dev|prod` and the GH `env` input select the profile. The image gets a stable `:dev` or `:prod` tag alias. `.env.example` is the only committed env file.
- CI: `.github/workflows/web-build.yml` builds multi-arch images and pushes the chart to `oci://ghcr.io/<org>/<repo>` on push to `main`. Image and chart are versioned **independently**.
- CD: `.github/workflows/web-deploy.yml` is manual-only, takes an `env` input, and decouples `chart_version` from `image_tag` so each can be rolled back on its own.

Common scripts:

- `npm run web` — start the dev server for web.
- `npx expo export --platform web` — produce a local static build in `dist/`.
- `npm run local:build` — build the production image via `scripts/local-build.sh` (uses `.env.local`).
- `npm run local:build:dev` / `npm run local:build:prod` — same, but loads `.env.dev` / `.env.prod`.
- `npm run local:build:dev:push` / `npm run local:build:prod:push` — same, plus push to `ghcr.io`.
- `npm run local:env:dev` / `npm run local:env:prod` — bootstrap `.env.dev` / `.env.prod` from `.env.example`.
