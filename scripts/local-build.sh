#!/usr/bin/env bash
# -----------------------------------------------------------------------------
# local-build.sh — local equivalent of the `image` job in
# .github/workflows/web-build.yml.
#
# Builds the production container image from your laptop and optionally
# pushes it to ghcr.io. Use this when GH Actions is too slow or you need a
# build without round-tripping through the CI runner.
#
# Usage:
#   ./scripts/local-build.sh                       # build for amd64, load into local docker
#   ./scripts/local-build.sh --push                # build + push to ghcr.io (uses your local gh auth)
#   ./scripts/local-build.sh --push --tag mytag    # custom tag (default: sha-<git short sha>)
#   ./scripts/local-build.sh --platform arm64      # build for arm64 (e.g. Apple Silicon)
#   ./scripts/local-build.sh --no-cache            # bypass Docker layer cache
#
# Environment variables (read from .env.local or the shell):
#   EXPO_PUBLIC_CONVEX_URL       required
#   EXPO_PUBLIC_CONVEX_SITE_URL  required
#   GHCR_OWNER                   defaults to your `gh auth status` user or "moto999999"
#   IMAGE_NAME                   defaults to "recuerdos-web"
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

for arg in "$@"; do
  case "$arg" in
    --push)         PUSH=1; LOAD=0 ;;
    --no-load)      LOAD=0 ;;
    --platform=*)   PLATFORM="${arg#*=}" ;;
    --tag=*)        TAG="${arg#*=}" ;;
    --no-cache)     NO_CACHE=1; CACHE_FROM=""; CACHE_TO="" ;;
    --help|-h)
      cat <<'USAGE'
local-build.sh — local equivalent of the `image` job in
.github/workflows/web-build.yml.

Builds the production container image from your laptop and optionally
pushes it to ghcr.io. Use this when GH Actions is too slow or you need a
build without round-tripping through the CI runner.

Usage:
  ./scripts/local-build.sh                       build for amd64, load into local docker
  ./scripts/local-build.sh --push                build + push to ghcr.io (uses your local gh auth)
  ./scripts/local-build.sh --push --tag mytag    custom tag (default: sha-<git short sha>)
  ./scripts/local-build.sh --platform arm64      build for arm64 (e.g. Apple Silicon)
  ./scripts/local-build.sh --no-cache            bypass Docker layer cache

Environment variables (read from .env.local or the shell):
  EXPO_PUBLIC_CONVEX_URL       required
  EXPO_PUBLIC_CONVEX_SITE_URL  required
  GHCR_OWNER                   defaults to your `gh auth status` user or "moto999999"
  IMAGE_NAME                   defaults to "recuerdos-web"
USAGE
      exit 0
      ;;
    *) echo "Unknown argument: $arg" >&2; exit 2 ;;
  esac
done

# ---- env --------------------------------------------------------------------
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$PROJECT_ROOT"

# Load .env.local if present (matches what GH Actions uses as secrets).
if [ -f .env.local ]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env.local
  set +a
fi

: "${EXPO_PUBLIC_CONVEX_URL:?EXPO_PUBLIC_CONVEX_URL is required (set it in .env.local)}"
: "${EXPO_PUBLIC_CONVEX_SITE_URL:?EXPO_PUBLIC_CONVEX_SITE_URL is required (set it in .env.local)}"

# Resolve ghcr owner.
GHCR_OWNER="${GHCR_OWNER:-}"
if [ -z "$GHCR_OWNER" ]; then
  if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
    GHCR_OWNER="$(gh api user --jq .login 2>/dev/null || true)"
  fi
  GHCR_OWNER="${GHCR_OWNER:-moto999999}"
fi

IMAGE_NAME="${IMAGE_NAME:-recuerdos-web}"
IMAGE_REPO="ghcr.io/${GHCR_OWNER}/${IMAGE_NAME}"

# Resolve tag. Default: sha-<git short sha>, matching the GH Actions scheme.
if [ -z "$TAG" ]; then
  if command -v git >/dev/null 2>&1 && [ -d .git ]; then
    SHA="$(git rev-parse --short=7 HEAD)"
  else
    SHA="local-$(date +%s)"
  fi
  TAG="sha-${SHA}"
fi

FULL_TAG="${IMAGE_REPO}:${TAG}"
LATEST_TAG="${IMAGE_REPO}:latest"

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
  # Also push :latest when pushing from a clean tree on main.
  if git symbolic-ref --quiet --short HEAD 2>/dev/null | grep -q '^main$' && \
     [ -z "$(git status --porcelain 2>/dev/null)" ]; then
    BUILD_ARGS+=(--tag "${LATEST_TAG}")
  fi
fi

# Build (and push) in a single invocation. `--load` and `--push` are
# mutually exclusive in buildx; LOAD is forced to 0 when PUSH=1 above.
echo "==> docker buildx build ${BUILD_ARGS[*]} ."
docker buildx build "${BUILD_ARGS[@]}" .

if [ "$PUSH" = 1 ]; then
  echo "==> Pushed: ${FULL_TAG}"
  if [[ "$BUILD_ARGS" == *"${LATEST_TAG}"* ]]; then
    echo "==> Pushed: ${LATEST_TAG}"
  fi
elif [ "$LOAD" = 1 ]; then
  echo "==> Loaded locally: ${FULL_TAG}"
  echo "    Run:  docker run --rm -p 8080:8080 ${FULL_TAG}"
fi
