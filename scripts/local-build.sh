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
CACHE_DIR="/tmp/recuerdos-docker-cache"
CACHE_TO="type=local,dest=${CACHE_DIR},mode=max"
# cache-from requires a src; only attach it when the cache directory exists,
# otherwise buildx errors out with "local cache importer requires src".
CACHE_FROM=""
if [ -d "$CACHE_DIR" ] && [ -n "$(ls -A "$CACHE_DIR" 2>/dev/null)" ]; then
  CACHE_FROM="type=local,src=${CACHE_DIR}"
fi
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
  # .env.dev and .env.prod are untracked, gitignored, and live on the
  # developer's machine only. They start as templates with placeholders
  # (shipped as .env.example) and the user fills in real values. This is
  # a reminder to do that, not a guard against leakage.
  case "$ENV_FILE" in
    .env.dev|.env.prod)
      if grep -qE "YOUR_|REPLACE_ME" "$ENV_FILE" 2>/dev/null; then
        echo "    Note: $ENV_FILE still has placeholders. Edit it with real"
        echo "    Convex URLs for the ${PROFILE_LABEL} deployment:"
        echo "      \$EDITOR $ENV_FILE"
        echo "    (Or copy from the template: cp .env.example $ENV_FILE)"
      fi
      ;;
  esac
else
  echo "Env file not found: $ENV_FILE" >&2
  case "$PROFILE" in
    dev|prod|"")
      cat >&2 <<EOF
Hint: create the file from the template and fill in the real values:
  cp .env.example $ENV_FILE
  # edit $ENV_FILE, then re-run
EOF
      ;;
  esac
  exit 1
fi

: "${EXPO_PUBLIC_CONVEX_URL:?EXPO_PUBLIC_CONVEX_URL is required (set in $ENV_FILE)}"
: "${EXPO_PUBLIC_CONVEX_SITE_URL:?EXPO_PUBLIC_CONVEX_SITE_URL is required (set in $ENV_FILE)}"

# Refuse to build with a placeholder URL — almost always a copy-paste mistake.
# Even local-only builds should fail here, otherwise you end up with a dist/
# that only works against a fake Convex.
for VAR in EXPO_PUBLIC_CONVEX_URL EXPO_PUBLIC_CONVEX_SITE_URL; do
  case "${!VAR}" in
    *YOUR_*|*REPLACE_ME*)
      cat >&2 <<EOF
$VAR still has a placeholder: ${!VAR}

Edit $ENV_FILE and replace the placeholder with the real Convex URL, e.g.:

  EXPO_PUBLIC_CONVEX_URL=https://joyous-goldfinch-620.eu-west-1.convex.cloud
  EXPO_PUBLIC_CONVEX_SITE_URL=https://joyous-goldfinch-620.eu-west-1.convex.site

Then re-run.
EOF
      exit 1
      ;;
  esac
done

# Sanity-check the file path that gets baked into the image is one of the
# expected per-profile files. .env.local is used as the default profile, so
# it should not be a Convex production file by accident.
if [ "$PROFILE_LABEL" = "prod" ] && [ "$ENV_FILE" != ".env.prod" ]; then
  echo "Profile=prod but loading $ENV_FILE. Refusing to build." >&2
  exit 1
fi
if [ "$PROFILE_LABEL" = "dev" ] && [ "$ENV_FILE" != ".env.dev" ]; then
  echo "Profile=dev but loading $ENV_FILE. Refusing to build." >&2
  exit 1
fi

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
#
# ghcr.io needs a token with `write:packages` (a classic PAT, a
# fine-grained PAT, or a GitHub App installation token). The OAuth
# token from `gh auth login` (prefix `gho_`) does NOT work for the
# container registry — Docker will accept it but pushes will 403.
if [ "$PUSH" = 1 ]; then
  echo "==> Logging in to ghcr.io as ${GHCR_OWNER}"
  AUTH_OK=0

  # 1) Explicit GHCR_TOKEN (most reliable).
  if [ -n "${GHCR_TOKEN:-}" ]; then
    if echo "$GHCR_TOKEN" | docker login ghcr.io -u "$GHCR_OWNER" --password-stdin >/dev/null 2>&1; then
      AUTH_OK=1
    else
      echo "GHCR_TOKEN login failed; trying fallbacks." >&2
    fi
  fi

  # 2) gh CLI token, but only if it actually has package-write scope.
  if [ "$AUTH_OK" = 0 ] && command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
    GH_TOKEN="$(gh auth token 2>/dev/null || true)"
    if [ -n "$GH_TOKEN" ] && [[ "$GH_TOKEN" != gho_* ]]; then
      if echo "$GH_TOKEN" | docker login ghcr.io -u "$GHCR_OWNER" --password-stdin >/dev/null 2>&1; then
        AUTH_OK=1
      fi
    fi
  fi

  # 3) Interactive docker login as a last resort.
  if [ "$AUTH_OK" = 0 ]; then
    if [ -t 0 ]; then
      docker login ghcr.io -u "$GHCR_OWNER" || exit 1
    else
      cat >&2 <<EOF
Not logged in to ghcr.io and not in a TTY for interactive login.

Set GHCR_TOKEN to a token with write:packages scope:
  1. Create a PAT at https://github.com/settings/tokens (classic, write:packages)
     or https://github.com/settings/personal-access-tokens/new (fine-grained, Packages: write)
  2. export GHCR_TOKEN=ghp_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
  3. re-run this script

(gho_* tokens from \`gh auth login\` do NOT work for the container registry.)
EOF
      exit 1
    fi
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
