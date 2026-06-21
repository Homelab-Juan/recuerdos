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

- **Stage 1 — `node:22-alpine`**: runs `npm ci` then `npx expo export --platform web --output-dir dist`. The Convex URL is baked in at build time via the `EXPO_PUBLIC_CONVEX_URL` build argument.
- **Stage 2 — `nginxinc/nginx-unprivileged:1.29-alpine`**: copies the `dist/` folder, ships a custom `nginx.conf` configured for SPA fallback, immutable cache for `/_expo/static/`, no-cache for `index.html`, gzip, security headers, and a `/healthz` endpoint for Kubernetes probes.

The image:

- Runs as the unprivileged `nginx` user (UID 101).
- Listens on port 8080.
- Is hardened (read-only root filesystem is enforced by the Helm chart, not the image).

`.dockerignore` excludes `node_modules`, `.git`, `dist/`, `android/`, `ios/`, `convex-tmp`, etc. The image build is self-contained.

### Build args

| Arg | Required | Source | Purpose |
|---|---|---|---|
| `EXPO_PUBLIC_CONVEX_URL` | yes | `secrets.EXPO_PUBLIC_CONVEX_URL` | The Convex deployment the app talks to. |
| `EXPO_PUBLIC_CONVEX_SITE_URL` | yes | `secrets.EXPO_PUBLIC_CONVEX_SITE_URL` | The Convex site URL used by `@convex-dev/auth`. |

Both must be set in **GitHub repository secrets** (Settings → Secrets and variables → Actions) before the workflow can build a working image.

> **Note on `NODE_ENV`:** The Dockerfile deliberately does **not** set `NODE_ENV=production`. With it set, Metro skips the `tsconfig.json` `paths` resolver and `@/...` imports fail. `CI=1` is set instead — it has the same effect for `npm` without breaking Metro.

---

## 2. CI

`.github/workflows/web-build.yml` runs on:

- push to `main` (filtered to source-affecting paths)
- pull request to `main` (build only, no push)
- manual `workflow_dispatch`

It builds multi-arch images (`linux/amd64`, `linux/arm64`) and pushes to `ghcr.io/<github-org>/recuerdos-web` with tags:

- `<short-sha>` (e.g. `a1b2c3d`)
- `latest` (only on push to `main`)
- `pr-<n>` on pull requests (build-only, no push)

After the first successful build, **make the package public** (or grant your cluster pull access via a `imagePullSecret`) at `https://github.com/orgs/<org>/packages/container/recuerdos-web`.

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
  name: external
  namespace: recuerdos
spec:
  gatewayClassName: nginx
  listeners:
    - name: https
      port: 443
      protocol: HTTPS
      tls:
        mode: Terminate
        certificateRefs:
          - kind: Secret
            name: recuerdos-web-tls
        options:
          cert-manager.io/issuer-kind: ClusterIssuer
          cert-manager.io/issuer-name: letsencrypt-prod
```

```sh
kubectl apply -f gateway.yaml
```

Make sure `cert-manager` is installed and a `ClusterIssuer` named `letsencrypt-prod` exists.

**3.4. Install the chart**

Create a `my-prod.yaml` overlay:

```yaml
# my-prod.yaml
image:
  tag: a1b2c3d   # short SHA from the CI run

gateway:
  httproute:
    host: app.recuerdos.example.com
    gatewayRef:
      name: external
      sectionName: https
    tls:
      enabled: true
      certManager:
        issuerName: letsencrypt-prod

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
curl -i https://app.recuerdos.example.com/healthz
```

---

## 4. Gateway API routing

`templates/httproute.yaml` renders a `gateway.networking.k8s.io/v1` `HTTPRoute` that:

- Attaches to an existing `Gateway` (`gateway.httproute.gatewayRef.name`).
- Listens on a single hostname (`gateway.httproute.host`).
- Routes every path (`PathPrefix: /`) to the chart's `Service`.
- Configures TLS via the `routeOption` extension that cert-manager watches. The TLS `secretName` is also referenced explicitly so the Gateway can attach the cert.

Common values to override at install time:

| Value | Default | Notes |
|---|---|---|
| `gateway.httproute.host` | `recuerdos.example.com` | Public hostname. |
| `gateway.httproute.gatewayClassName` | `nginx` | Switch to your GatewayClass (`istio`, `gke-l7-gxlb`, …). |
| `gateway.httproute.gatewayRef.name` | `external` | Name of an existing Gateway in the cluster. |
| `gateway.httproute.gatewayRef.namespace` | _empty_ | Leave empty to attach to a same-namespace Gateway. |
| `gateway.httproute.tls.secretName` | `recuerdos-web-tls` | Must match the `certificateRefs` on the Gateway listener. |
| `gateway.httproute.tls.certManager.issuerName` | `letsencrypt-prod` | Empty disables the cert-manager annotation. |

To have this chart create the Gateway itself (single-app clusters), set `gateway.createGateway: true` and provide a `gateway.gateway.listeners` list. Off by default.

---

## 5. Runbook

### Upgrade to a new image

```sh
helm upgrade recuerdos-web ./helm/recuerdos-web \
  -n recuerdos \
  -f my-prod.yaml \
  --set image.tag=<new-sha>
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
