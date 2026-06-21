#!/usr/bin/env bash
# -----------------------------------------------------------------------------
# local-build.sh — local equivalent of the `image` job in
# .github/workflows/web-build.yml.
#
# Builds the production container image from your laptop and optionally
# pushes it to ghcr.io. Use this when GH Actions is too slow or you need a
# build without round-tripping through the CI runner.
#
# Profiles:
#   --env=dev|prod            load .env.dev or .env.prod
#   --env=path/to/.env.anything   load a custom file
#   (no --env)                load .env.local (Convex dev deployment)
# -----------------------------------------------------------------------------

set -euo pipefail

# ---- args -------------------------------------------------------------------
PUSH=0
TAG=""
PLATFORM="$(uname -m | sed -e 's/x86_64/amd64/' -e 's/aarch64/arm64/')"
CACHE_FROM="type=local"
CACHE_TO="type=local,dest=/tmp/recuerdos-docker-cache,mode=max"
NO_CACHE=0
LOAD=1
PROFILE=""            # "" (use .env.local), "dev", "prod", or "file:<path>"
PROFILE_LABEL="local"  # surfaced in the tag, e.g. sha-<sha>-dev
EXTRA_TAG=""          # additional tag to push, e.g. "prod"

for arg in "$@"; do
  case "$arg" in
    --push)         PUSH=1; LOAD=0 ;;
    --no-load)      LOAD=0 ;;
    --platform=*)   PLATFORM="${arg#*=}" ;;
    --tag=*)        TAG="${arg#*=}" ;;
    --env=*)
      PROFILE="${arg#*=}"
      case "$PROFILE" in
        dev|prod)   PROFILE_LABEL="$PROFILE" ;;
        file:*)     PROFILE_LABEL="custom" ;;
        /*|./*|*.env|*.env.*)
                      PROFILE="file:$PROFILE"; PROFILE_LABEL="custom" ;;
        *)          echo "Unknown --env value: $PROFILE (expected dev|prod|file:<path>)" >&2; exit 2 ;;
      esac
      ;;
    --no-cache)     NO_CACHE=1; CACHE_FROM=""; CACHE_TO="" ;;
    --help|-h)
      cat <<'USAGE'
local-build.sh — local equivalent of the `image` job in
.github/workflows/web-build.yml.

Builds the production container image from your laptop and optionally
pushes it to ghcr.io. Use this when GH Actions is too slow or you need a
build without round-tripping through the CI runner.

Profiles (sets the Convex deployment baked into the image):
  --env=dev                       load .env.dev
  --env=prod                      load .env.prod (also tags the image :prod)
  --env=file:path/to/.env.anything  load a custom env file
  (no --env)                      load .env.local (Convex dev deployment)

Common flags:
  --push                build + push to ghcr.io (uses gh auth or $GHCR_TOKEN)
  --tag=mytag           custom tag (default: sha-<git short sha>[-<profile>])
  --platform=arm64      build for arm64 (e.g. Apple Silicon)
  --no-cache            bypass Docker layer cache

Examples:
  ./scripts/local-build.sh --env=dev
  ./scripts/local-build.sh --env=prod --push
  ./scripts/local-build.sh --env=dev --push --tag=feature-x
  ./scripts/local-build.sh --env=file:/run/secrets/prod.env --push

Environment variables:
  EXPO_PUBLIC_CONVEX_URL       required (set via the --env file)
  EXPO_PUBLIC_CONVEX_SITE_URL  required (set via the --env file)
  GHCR_OWNER                   defaults to your `gh auth status` user or "moto999999"
  IMAGE_NAME                   defaults to "recuerdos-web"
  GHCR_TOKEN                   optional PAT with write:packages
USAGE
      exit 0
      ;;
    *) echo "Unknown argument: $arg" >&2; exit 2 ;;
  esac
done

# ---- locate project and load env file ---------------------------------------
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$PROJECT_ROOT"

case "$PROFILE" in
  "")       ENV_FILE=".env.local" ;;
  dev)      ENV_FILE=".env.dev" ;;
  prod)     ENV_FILE=".env.prod" ;;
  file:*)   ENV_FILE="${PROFILE#file:}" ;;
esac

if [ -f "$ENV_FILE" ]; then
  set -a
  # shellcheck disable=SC1090
  . "$ENV_FILE"
  set +a
  echo "==> Loaded env file: $ENV_FILE"
else
  echo "Env file not found: $ENV_FILE" >&2
  case "$PROFILE" in
    dev|prod|"")
      cat >&2 <<EOF
Hint: copy the template and fill in the real values:
  cp .env.${PROFILE:-local-example} .env.${PROFILE:-local}
  # edit and re-run
EOF
      ;;
  esac
  exit 1
fi

: "${EXPO_PUBLIC_CONVEX_URL:?EXPO_PUBLIC_CONVEX_URL is required (set in $ENV_FILE)}"
: "${EXPO_PUBLIC_CONVEX_SITE_URL:?EXPO_PUBLIC_CONVEX_SITE_URL is required (set in $ENV_FILE)}"

# Refuse to push a placeholder URL — almost always a copy-paste mistake.
for VAR in EXPO_PUBLIC_CONVEX_URL EXPO_PUBLIC_CONVEX_SITE_URL; do
  case "${!VAR}" in
    *YOUR_*|*REPLACE_ME*) echo "$VAR still has a placeholder: ${!VAR}" >&2; exit 1 ;;
  esac
done

# ---- resolve ghcr owner and tags --------------------------------------------
GHCR_OWNER="${GHCR_OWNER:-}"
if [ -z "$GHCR_OWNER" ]; then
  if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
    GHCR_OWNER="$(gh api user --jq .login 2>/dev/null || true)"
  fi
  GHCR_OWNER="${GHCR_OWNER:-moto999999}"
fi

IMAGE_NAME="${IMAGE_NAME:-recuerdos-web}"
IMAGE_REPO="ghcr.io/${GHCR_OWNER}/${IMAGE_NAME}"

# Default tag: sha-<short-sha>[-<profile>]
if [ -z "$TAG" ]; then
  if command -v git >/dev/null 2>&1 && [ -d .git ]; then
    SHA="$(git rev-parse --short=7 HEAD)"
  else
    SHA="local-$(date +%s)"
  fi
  if [ "$PROFILE_LABEL" != "local" ]; then
    TAG="sha-${SHA}-${PROFILE_LABEL}"
  else
    TAG="sha-${SHA}"
  fi
fi

# For prod builds, also push a stable :prod alias.
if [ "$PROFILE_LABEL" = "prod" ] && [ "$PUSH" = 1 ] && [ -z "$EXTRA_TAG" ]; then
  EXTRA_TAG="prod"
fi

FULL_TAG="${IMAGE_REPO}:${TAG}"
LATEST_TAG="${IMAGE_REPO}:latest"

echo "==> Profile   : ${PROFILE_LABEL}"
echo "==> Image     : ${IMAGE_REPO}"
echo "==> Tag       : ${TAG}"
echo "==> Platform  : ${PLATFORM}"
echo "==> Push      : ${PUSH}"
echo "==> Load local: ${LOAD}"

# ---- login (only if pushing) -----------------------------------------------
if [ "$PUSH" = 1 ]; then
  echo "==> Logging in to ghcr.io as ${GHCR_OWNER}"
  if [ -n "${GHCR_TOKEN:-}" ]; then
    echo "$GHCR_TOKEN" | docker login ghcr.io -u "$GHCR_OWNER" --password-stdin
  elif command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
    GH_TOKEN="$(gh auth token 2>/dev/null || true)"
    if [ -z "$GH_TOKEN" ]; then
      echo "gh auth token empty; falling back to interactive docker login" >&2
      docker login ghcr.io -u "$GHCR_OWNER"
    else
      echo "$GH_TOKEN" | docker login ghcr.io -u "$GHCR_OWNER" --password-stdin
    fi
  else
    docker login ghcr.io -u "$GHCR_OWNER"
  fi
fi

# ---- build (and optionally push) -------------------------------------------
BUILD_ARGS=(
  --build-arg "EXPO_PUBLIC_CONVEX_URL=${EXPO_PUBLIC_CONVEX_URL}"
  --build-arg "EXPO_PUBLIC_CONVEX_SITE_URL=${EXPO_PUBLIC_CONVEX_SITE_URL}"
  --platform "linux/${PLATFORM}"
  --tag "${FULL_TAG}"
  --label "org.opencontainers.image.revision=$(git rev-parse HEAD 2>/dev/null || echo unknown)"
  --label "org.opencontainers.image.source=https://github.com/${GHCR_OWNER}/recuerdos"
  --label "dev.recuerdos.profile=${PROFILE_LABEL}"
)

if [ -n "$CACHE_FROM" ]; then
  BUILD_ARGS+=(--cache-from "$CACHE_FROM")
fi
if [ -n "$CACHE_TO" ]; then
  BUILD_ARGS+=(--cache-to "$CACHE_TO")
fi
if [ "$NO_CACHE" = 1 ]; then
  BUILD_ARGS+=(--no-cache)
fi
if [ "$LOAD" = 1 ]; then
  BUILD_ARGS+=(--load)
fi
if [ "$PUSH" = 1 ]; then
  BUILD_ARGS+=(--push)
  # Also push :latest when pushing from a clean tree on main (any profile).
  if git symbolic-ref --quiet --short HEAD 2>/dev/null | grep -q '^main$' && \
     [ -z "$(git status --porcelain 2>/dev/null)" ]; then
    BUILD_ARGS+=(--tag "${LATEST_TAG}")
  fi
  # Also push the profile alias when set (e.g. :prod).
  if [ -n "$EXTRA_TAG" ]; then
    BUILD_ARGS+=(--tag "${IMAGE_REPO}:${EXTRA_TAG}")
  fi
fi

echo "==> docker buildx build ${BUILD_ARGS[*]} ."
docker buildx build "${BUILD_ARGS[@]}" .

if [ "$PUSH" = 1 ]; then
  echo "==> Pushed: ${FULL_TAG}"
  if [[ " ${BUILD_ARGS[*]} " == *" ${LATEST_TAG} "* ]]; then
    echo "==> Pushed: ${LATEST_TAG}"
  fi
  if [ -n "$EXTRA_TAG" ]; then
    echo "==> Pushed: ${IMAGE_REPO}:${EXTRA_TAG}"
  fi
elif [ "$LOAD" = 1 ]; then
  echo "==> Loaded locally: ${FULL_TAG}"
  echo "    Run:  docker run --rm -p 8080:8080 ${FULL_TAG}"
fi
