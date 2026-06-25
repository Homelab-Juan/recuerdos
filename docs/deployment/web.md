# Web deployment

This app is an Expo Router project. The web target builds a **static SPA** (configured via `"web": { "output": "static" }` in `app.json`) that ships as a container image and is deployed to Kubernetes.

This document covers:

1. How the build works
2. How the container image is produced
3. How to deploy to a Kubernetes cluster using the bundled Helm chart
4. Gateway API routing
5. Operational runbook (upgrade, rollback, troubleshoot)

---

## 1. Build pipeline

`Dockerfile` is a two-stage build:

- **Stage 1 — `node:22-alpine`**: runs `pnpm install --frozen-lockfile` then `npx expo export --platform web --output-dir dist`. The Convex URL is baked in at build time via the `EXPO_PUBLIC_CONVEX_URL` build argument.
- **Stage 2 — `nginxinc/nginx-unprivileged:1.29-alpine`**: copies the `dist/` folder, ships a custom `nginx.conf` configured for SPA fallback, immutable cache for `/_expo/static/`, no-cache for `index.html`, gzip, security headers, and a `/healthz` endpoint for Kubernetes probes.

The image:

- Runs as the unprivileged `nginx` user (UID 101).
- Listens on port 8080.
- Is hardened (read-only root filesystem is enforced by the Helm chart, not the image).

`.dockerignore` excludes `node_modules`, `.git`, `dist/`, `android/`, `ios/`, `convex-tmp`, etc. The image build is self-contained.

### Build args

| Arg | Required | Source | Purpose |
|---|---|---|---|
| `EXPO_PUBLIC_CONVEX_URL` | yes | `secrets.EXPO_PUBLIC_CONVEX_URL_<ENV>` | The Convex deployment the app talks to. |
| `EXPO_PUBLIC_CONVEX_SITE_URL` | yes | `secrets.EXPO_PUBLIC_CONVEX_SITE_URL_<ENV>` | The Convex site URL used by `@convex-dev/auth`. |

`<ENV>` is one of `DEV` or `PROD`, selected by the `env` input on the workflow (or `--env=dev|prod` for the local script). See [§2.5 — Env profiles](#25-env-profiles) for the full setup.

For local builds without the workflow, the values come from `.env.local`, `.env.dev`, or `.env.prod` (see [§2.3](#23-local-build--push-skip-the-ci-runner)).

> **Note on `NODE_ENV`:** The Dockerfile deliberately does **not** set `NODE_ENV=production`. With it set, Metro skips the `tsconfig.json` `paths` resolver and `@/...` imports fail. `CI=1` is set instead — it has the same effect for `npm` without breaking Metro.

---

## 2. CI

The web pipeline is split into two workflows that publish **independent artifacts** (the container image and the Helm chart) and a third workflow that deploys them. They are not chained — each can be triggered, versioned, and rolled back on its own.

### 2.1 `web-build.yml` — build & publish

Runs on:

- push to `main` (filtered to source-affecting paths)
- pull request to `main` (build only, no push)
- manual `workflow_dispatch` with `target: image | chart | all`

It has three independent jobs:

| Job | Trigger | Output |
|---|---|---|
| `image` | always (push/PR/dispatch) | multi-arch image pushed to `ghcr.io/<owner>/recuerdos-web:<sha>` and `:sha-<sha>` |
| `chart-lint` | always | `helm lint` + `helm template` smoke test |
| `chart-publish` | push to main or dispatch | OCI chart pushed to `oci://ghcr.io/<owner>/recuerdos-web:<chart-version>` |

**Versioning:**

- **Image tag** = `sha-<short-sha>` (e.g. `sha-a1b2c3d`). The short SHA is also pushed as a redundant alias so tools that don't support `:` in tags still work. There is no `latest` — every image is pinned to a commit.
- **Chart version** = whatever is in `helm/recuerdos-web/Chart.yaml`'s `version:` field. Override per-run with `chart_version` input. Bump the version in a release commit when you want a new chart artifact.

After the first successful build, **make the package public** (or grant your cluster pull access via a `imagePullSecret`) at `https://github.com/orgs/<org>/packages/container/recuerdos-web`.

### 2.2 `web-deploy.yml` — manual deploy

A separate workflow (`.github/workflows/web-deploy.yml`) consumes the published artifacts. It is **manual only** (`workflow_dispatch`) and **decoupled**: the `chart_version` and `image_tag` inputs are independent, so you can:

- Roll forward the image without releasing a new chart (e.g. hotfix).
- Roll back the chart to a previous revision without rebuilding the image.
- Update only the chart (e.g. ingress change) and point at the same image.

Inputs:

| Input | Required | Default | Notes |
|---|---|---|---|
| `action` | yes | `upgrade` | `install` / `upgrade` / `uninstall` |
| `chart_version` | yes | `0.1.0` | The OCI chart revision to install |
| `image_tag` | yes | — | The image tag the chart will deploy (e.g. `sha-a1b2c3d`) |
| `namespace` | yes | `recuerdos` | Kubernetes namespace |
| `release_name` | yes | `recuerdos-web` | Helm release name |
| `host` | yes | `recuerdos.juancasa.party` | Public hostname for the HTTPRoute |
| `gateway_name` | yes | `juancasa-gateway` | Existing Gateway to attach to |
| `gateway_namespace` | no | _empty_ | Namespace of the Gateway |
| `dry_run` | no | `false` | Render manifests only, no cluster changes |

Setup before first use:

1. Add a `KUBECONFIG` repo secret containing the base64-encoded kubeconfig of a service account with `deploy` rights in the target cluster.
2. Optionally add a `production` GitHub Environment to gate the deploy job.

The job runs `helm upgrade` (or `install` / `uninstall`) against the OCI chart, sets `image.tag` and `gateway.httproute.*` from inputs, and waits for the rollout to settle.

### 2.3 Local build & push (skip the CI runner)

When GH Actions is too slow — or you want to iterate on the Dockerfile or nginx config without round-tripping through the runner — build and push directly from your laptop with `scripts/local-build.sh`. It is the local equivalent of the `image` job in `web-build.yml`: same build args, same tag scheme, same registry.

**Prerequisites**

- Docker Desktop (or any `docker buildx` setup) running.
- For pushing: `gh auth login` (preferred) or a `GHCR_TOKEN` env var (Personal Access Token with `write:packages`).
- The two Convex URLs in `.env.local` (or exported in your shell).

**Commands**

```sh
# Build for your local arch and load the image into the local Docker daemon.
# Output: ghcr.io/<owner>/recuerdos-web:sha-<short-sha>
pnpm run local:build --

# Build and push to ghcr.io. Also pushes :latest when on a clean main branch.
pnpm run local:build:push

# Custom tag
pnpm run local:build -- --tag=my-feature

# Apple Silicon
pnpm run local:build -- --platform=arm64

# Cold build, no layer cache
pnpm run local:build -- --no-cache
```

**How it picks the tag**

The default tag is `sha-<git short SHA>`, matching the GH Actions scheme, so a locally-built image and a CI-built image with the same SHA are byte-identical and interchangeable. Override with `--tag=…` for ad-hoc tags (e.g. `my-feature`, `pr-42`).

**Authentication for `--push`**

The script tries, in order:

1. `$GHCR_TOKEN` env var (PAT with `write:packages`).
2. `gh auth token` (if `gh` is installed and you are logged in).
3. Interactive `docker login` as a last resort.

The owner defaults to your `gh auth status` login, falling back to `moto999999`.

**Why use this over GH Actions**

- ~10× faster on a Mac (no runner cold-start, no QEMU setup, native arch).
- Iterate on `Dockerfile` / `nginx.conf` without burning CI minutes.
- Build a one-off image for a branch without merging.
- Push straight to ghcr.io from a feature branch for an ephemeral preview.

**Why still use GH Actions**

- Reproducible across machines.
- Free GHA cache and multi-arch without QEMU.
- Audit trail in PR checks.

### 2.5 Env profiles (dev vs prod Convex)

The image bakes its Convex deployment URL at build time, so dev and prod images are **different artifacts**. Profiles are passed via a single string (`dev` or `prod`) and select which secret group is used and which tag suffix the image gets.

**Local (one-time setup per profile):**

```
.env.example     - template, placeholders only, committed
.env.dev         - dev Convex URLs, gitignored, lives on your machine
.env.prod        - prod Convex URLs, gitignored, lives on your machine
.env.local       - default profile (no --env flag), gitignored
```

The profile-specific files (`.env.dev` / `.env.prod`) are the **only** files the dev/prod pnpm scripts read. They are gitignored, so each developer fills them in once on their machine and they never touch git. `.env.local` is left alone — it's the fallback for `pnpm run local:build` (no profile flag).

To set up the dev profile (one time):

```sh
pnpm run local:env:dev       # cp .env.example .env.dev if missing
$EDITOR .env.dev            # fill in the real dev Convex URLs
pnpm run local:build:dev:push
```

To set up the prod profile (one time):

```sh
pnpm run local:env:prod      # cp .env.example .env.prod if missing
$EDITOR .env.prod           # fill in the real prod Convex URLs
pnpm run local:build:prod:push
```

After that, `pnpm run local:build:dev:push` and `pnpm run local:build:prod:push` just work — they read `.env.dev` and `.env.prod` directly.

**Why the profile files are gitignored**

- A fresh clone has no `.env.dev` / `.env.prod`. Running `pnpm run local:env:dev` or `:prod` creates them from `.env.example`.
- Real Convex URLs never enter git, even by accident. You can `git add .` without thinking.
- The local build script refuses to push a URL that still contains `YOUR_` or `REPLACE_ME`, so a copy-paste mistake can't ship a broken image.

**Local script flags:**

```sh
./scripts/local-build.sh --env=dev          # uses .env.dev
./scripts/local-build.sh --env=prod         # uses .env.prod (also tags :prod)
./scripts/local-build.sh                    # uses .env.local (default)
./scripts/local-build.sh --env=file:/path/to/.env.anything
```

The script also sanity-checks that the loaded file matches the profile (a `--env=prod` build won't silently read `.env.local`).

**CI (per-env secret groups):**

| Profile | Secret group | Auto-tags |
|---|---|---|
| `dev`  | `EXPO_PUBLIC_CONVEX_URL_DEV` / `..._SITE_URL_DEV` | `sha-<sha>`, `sha-<sha>`, `dev` |
| `prod` | `EXPO_PUBLIC_CONVEX_URL_PROD` / `..._SITE_URL_PROD` | `sha-<sha>-prod`, `prod` |

The `env` input on `Web Build` selects the group. The `:dev` / `:prod` tag is a stable alias that always points at the most recent image for that profile — the deploy workflow uses it by default.

**Required GH secrets (Settings → Secrets and variables → Actions):**

```
EXPO_PUBLIC_CONVEX_URL_DEV         https://<dev>.convex.cloud
EXPO_PUBLIC_CONVEX_SITE_URL_DEV    https://<dev>.convex.site
EXPO_PUBLIC_CONVEX_URL_PROD        https://<prod>.convex.cloud
EXPO_PUBLIC_CONVEX_SITE_URL_PROD   https://<prod>.convex.site
KUBECONFIG_DEV                     base64-encoded kubeconfig for dev cluster
KUBECONFIG_PROD                    base64-encoded kubeconfig for prod cluster
```

(`KUBECONFIG_DEV/PROD` are read by the `Web Deploy` workflow; without them the deploy job fails fast with a clear error.)

**Why profiles as env, not as separate images per env**

- One Dockerfile, one chart, one set of GH Actions jobs. Less to maintain.
- The Convex URL is the only env-specific thing in the image; everything else is identical.
- The deploy workflow is the only place that knows which cluster you're targeting; the build doesn't care.

### 2.4 Local deploy (skip the deploy workflow)

If you prefer running the deploy from your laptop instead of via GitHub Actions:

```sh
helm upgrade recuerdos-web \
  oci://ghcr.io/<owner>/recuerdos-web \
  --version 0.1.0 \
  -n recuerdos \
  --set image.tag=sha-a1b2c3d \
  --set gateway.httproute.host=recuerdos.juancasa.party \
  --set gateway.httproute.gatewayRef.name=juancasa-gateway \
  --set imagePullSecrets[0].name=ghcr-secret
```

---

## 3. Kubernetes deploy (Helm)

The chart lives in [`helm/recuerdos-web/`](../../helm/recuerdos-web). It ships only Gateway API resources (no deprecated `networking.k8s.io/v1` `Ingress`).

### One-time setup

**3.1. Create the namespace**

```sh
kubectl create namespace recuerdos
```

**3.2. Create the Convex Secret**

The chart pulls `EXPO_PUBLIC_CONVEX_URL` from a Kubernetes `Secret` you create out-of-band (so the URL never lives in Git):

```sh
kubectl create secret generic recuerdos-convex \
  -n recuerdos \
  --from-literal=EXPO_PUBLIC_CONVEX_URL='https://your-deployment.eu-west-1.convex.cloud'
```

> The image is already built with the same value baked in. The Secret is exposed at runtime for the SPA's runtime env (e.g. for future runtime-config features or debug containers).

**3.2b. Create the image pull Secret (private registry)**

If the container image is in a private registry (ghcr.io packages are private by default), create a `docker-registry` Secret in the same namespace as the Deployment. The chart's default `imagePullSecrets` references `ghcr-secret`; override it via `--set imagePullSecrets` if you use a different name.

```sh
# Personal Access Token (classic) with `read:packages` scope
kubectl create secret docker-registry ghcr-secret \
  --docker-server=ghcr.io \
  --docker-username=moto999999 \
  --docker-password='<github-pat>' \
  --docker-email=<your-email> \
  -n recuerdos
```

For automated deployments, prefer a GitHub App installation token or a machine user; never use a personal password. The Secret can also be synced from an external secrets operator (e.g. External Secrets Operator pulling from AWS Secrets Manager or HashiCorp Vault).

**3.3. Create your shared Gateway**

This chart does **not** create a Gateway by default — most clusters have a single shared Gateway per cluster/namespace. If you don't already have one, create it (NGINX Gateway Fabric example):

```yaml
# gateway.yaml
apiVersion: gateway.networking.k8s.io/v1
kind: Gateway
metadata:
  name: juancasa-gateway
  namespace: recuerdos
  annotations:
    cert-manager.io/cluster-issuer: juancasa-party-prod-issuer
spec:
  gatewayClassName: cilium
  listeners:
    - protocol: HTTPS
      port: 443
      name: web-gw
      hostname: recuerdos.juancasa.party
      allowedRoutes:
        namespaces:
          from: Same
      tls:
        mode: Terminate
        certificateRefs:
          - kind: Secret
            name: recuerdos-web-cert
```

```sh
kubectl apply -f gateway.yaml
```

Make sure `cert-manager` is installed and a `ClusterIssuer` named `juancasa-party-prod-issuer` exists.

**3.4. Install the chart**

Create a `my-prod.yaml` overlay:

```yaml
# my-prod.yaml
image:
  tag: a1b2c3d   # short SHA from the CI run

gateway:
  httproute:
    host: recuerdos.juancasa.party
    gatewayRef:
      name: juancasa-gateway
      sectionName: web-gw

convex:
  existingSecretName: recuerdos-convex
```

Then:

```sh
helm install recuerdos-web ./helm/recuerdos-web \
  -n recuerdos \
  -f my-prod.yaml
```

**3.5. Verify**

```sh
# Pods
kubectl -n recuerdos get pods -l app.kubernetes.io/name=recuerdos-web

# HTTPRoute
kubectl -n recuerdos get httproute recuerdos-web

# Service
kubectl -n recuerdos get svc recuerdos-web

# Smoke test
curl -i https://recuerdos.juancasa.party/healthz
```

---

## 4. Release flow

The image and chart are versioned **independently**. A "release" is whatever you make of it — there is no global version number. Pick the level of change you want to ship.

### 4.1 Default: every push to `main` is a deployable image

Pushes to `main` automatically produce an image tagged `sha-<short-sha>` (e.g. `sha-a1b2c3d`) and a chart artifact at the version pinned in `helm/recuerdos-web/Chart.yaml` (default `0.1.0`). No human action is required to build or publish.

### 4.2 Shipping a code change

Code-only changes (no chart edits, no value changes) do **not** need a chart bump. Just merge to `main`, then deploy the new image against the same chart version:

1. Merge PR to `main`.
2. CI builds image `ghcr.io/<owner>/recuerdos-web:sha-<sha>`.
3. Trigger **Web Deploy** workflow with:
   - `action: upgrade`
   - `chart_version: 0.1.0` (unchanged)
   - `image_tag: sha-<sha>` (the new one)
4. Done. Rollout completes in ~1 min.

### 4.3 Shipping a chart change (e.g. new env var, resource limit, ingress tweak)

Chart changes need a **bumped chart version** so the OCI artifact is re-published:

1. Edit `helm/recuerdos-web/Chart.yaml` and bump `version:` (e.g. `0.1.0` → `0.2.0`). Bump `appVersion:` to the same short SHA if you want the chart's reported app version to match.
2. Commit and push to `main`.
3. CI publishes `oci://ghcr.io/<owner>/recuerdos-web:0.2.0`.
4. Trigger **Web Deploy** with `chart_version: 0.2.0` and the desired `image_tag`.

### 4.4 Hotfix: roll forward the image only

You don't need a new commit. The `web-build` workflow accepts an `image_tag` override, so you can re-tag an existing image or build from a specific commit/branch. But the normal path is:

1. Push a hotfix branch.
2. Manually run **Web Build** with `target: image` from that branch's SHA.
3. Deploy with that new `image_tag` against the existing chart.

### 4.5 Roll back

Roll back either the image, the chart, or both. Decoupling means they're independent.

**Roll back the image only** (chart stays at the same revision):

```sh
helm upgrade recuerdos-web \
  oci://ghcr.io/<owner>/recuerdos-web \
  --version 0.1.0 \
  -n recuerdos \
  --reuse-values \
  --set image.tag=sha-<previous-sha>
```

**Roll back the chart only** (image stays the same):

```sh
helm upgrade recuerdos-web \
  oci://ghcr.io/<owner>/recuerdos-web \
  --version <previous-chart-version> \
  -n recuerdos
```

**Roll back both**: `helm rollback recuerdos-web <revision> -n recuerdos` reverts to the last `helm` revision in the cluster's release history. Always available as the panic button.

### 4.6 Versioning conventions

| Artifact | Tag format | Bumped by | Frequency |
|---|---|---|---|
| Image | `sha-<short-sha>` | every push to `main` | every merge |
| Chart | SemVer in `Chart.yaml` (`0.1.0`) | manual PR | per chart change |
| Helm release (cluster) | auto-incremented by Helm | `helm` itself | per deploy |

**Why SemVer for the chart:**

- `MAJOR` — breaking chart changes (removed values, incompatible k8s API versions).
- `MINOR` — additive (new optional values, new templates).
- `PATCH` — bug fixes / non-functional edits (typos, doc comments).

The chart's `appVersion` is informational — it tracks the most recent image SHA baked in by CI but is not used for selection. Selection is by `image.tag`, set at deploy time.

### 4.7 Pre-release chart versions

For testing in a non-prod cluster, publish a `0.2.0-rc1` chart by overriding `chart_version` in **Web Build** (`target: chart`). The hyphen suffix is valid SemVer and Helm sorts pre-releases before the corresponding release. Deploy with that version, e.g. `--version 0.2.0-rc1`.

---

## 5. Gateway API routing

`templates/httproute.yaml` renders a `gateway.networking.k8s.io/v1` `HTTPRoute` that:

- Attaches to an existing `Gateway` (`gateway.httproute.gatewayRef.name`).
- Listens on a single hostname (`gateway.httproute.host`).
- Routes every path (`PathPrefix: /`) to the chart's `Service`.
- Configures TLS via the `routeOption` extension that cert-manager watches. The TLS `secretName` is also referenced explicitly so the Gateway can attach the cert.

Common values to override at install time:

| Value | Default | Notes |
|---|---|---|
| `gateway.httproute.host` | `recuerdos.juancasa.party` | Public hostname. |
| `gateway.httproute.gatewayClassName` | `cilium` | Switch to your GatewayClass (`nginx`, `istio`, `gke-l7-gxlb`, …). |
| `gateway.httproute.gatewayRef.name` | `juancasa-gateway` | Name of an existing Gateway in the cluster. |
| `gateway.httproute.gatewayRef.namespace` | _empty_ | Leave empty to attach to a same-namespace Gateway. |
| `gateway.httproute.gatewayRef.sectionName` | `web-gw` | Listener name on the Gateway. |
| `gateway.gateway.listeners[].hostname` | `recuerdos.juancasa.party` | Hostname on the listener (only used when `gateway.createGateway: true`). |
| `gateway.gateway.listeners[].tls.certificateRefs[].name` | `recuerdos-web-cert` | TLS cert name. Must match the cert-manager-managed Secret on the Gateway. |
| `gateway.gateway.annotations` | `cert-manager.io/cluster-issuer: juancasa-party-prod-issuer` | Applied to the Gateway when `gateway.createGateway: true`. For an externally-managed Gateway, the annotation lives on that Gateway. |

To have this chart create the Gateway itself (single-app clusters), set `gateway.createGateway: true` and provide a `gateway.gateway.listeners` list. Off by default.

---

## 6. Runbook

### Upgrade to a new image

The simplest path: re-run the **Web Deploy** workflow with no `image_tag` — it uses the `:dev` / `:prod` alias, which always points at the most recent image for that profile.

To pin a specific image:

```sh
helm upgrade recuerdos-web ./helm/recuerdos-web \
  -n recuerdos \
  -f my-prod.yaml \
  --set image.tag=sha-<new-sha>-prod
```

The chart's `Deployment` uses a `checksum/config` annotation over the rendered `secret.yaml` template, so any change to the Convex Secret (or fallback) also triggers a rolling restart.

### Roll back

```sh
helm history recuerdos-web -n recuerdos
helm rollback recuerdos-web <revision> -n recuerdos
```

### Tail logs

```sh
kubectl -n recuerdos logs -l app.kubernetes.io/name=recuerdos-web -f
```

### Common failures

| Symptom | Likely cause | Fix |
|---|---|---|
| Pods `CrashLoopBackOff`, logs: `nginx: [emerg]` | `nginx.conf` change broke the config | Run `docker run --rm -i IMAGE nginx -t` to validate; fix and rebuild. |
| Pods `ImagePullBackOff` | ghcr package is private and no pull secret | Either make the package public, or create a `docker-registry` Secret in the namespace and reference it via `imagePullSecrets` (the chart defaults to `ghcr-secret`). See [§3.2b](#32b-create-the-image-pull-secret-private-registry). |
| `404 Not Found` on deep links | Edge proxy not honouring SPA fallback | Make sure the Gateway strips path prefixes before forwarding. NGINX Gateway Fabric does this by default. |
| Auth callback fails on web | `EXPO_PUBLIC_CONVEX_SITE_URL` mismatch | Rebuild the image with the correct site URL. |

### Local smoke test

```sh
docker build -t recuerdos-web:dev .
docker run --rm -p 8080:8080 recuerdos-web:dev
# open http://localhost:8080/
```

### Tear down

```sh
helm uninstall recuerdos-web -n recuerdos
kubectl delete secret recuerdos-convex -n recuerdos
```
