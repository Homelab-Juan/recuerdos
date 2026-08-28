#!/usr/bin/env bash
# Build a local Android release APK against the production Convex deployment.
# This script intentionally does not install unless --install=<adb serial> is
# supplied explicitly.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
ENV_FILE="$PROJECT_ROOT/.env.prod"
INSTALL_SERIAL=""
PERF_BASELINE=0

usage() {
  cat <<'USAGE'
Usage: ./scripts/local-apk-release.sh [--env=path] [--install=<adb serial>] [--perf-baseline]

Builds an Android release APK using .env.prod by default. A custom env file
must be selected explicitly with --env=path. Installation is never automatic.
USAGE
}

for arg in "$@"; do
  case "$arg" in
    --env=*) ENV_FILE="${arg#*=}" ;;
    --install=*) INSTALL_SERIAL="${arg#*=}" ;;
    --perf-baseline) PERF_BASELINE=1 ;;
    --help|-h) usage; exit 0 ;;
    *) echo "Unknown argument: $arg" >&2; usage >&2; exit 2 ;;
  esac
done

if [[ "$ENV_FILE" != /* ]]; then
  ENV_FILE="$PROJECT_ROOT/$ENV_FILE"
fi
if [[ ! -f "$ENV_FILE" ]]; then
  echo "ERROR: env file not found: $ENV_FILE" >&2
  exit 1
fi
if [[ "$ENV_FILE" == "$PROJECT_ROOT/.env.local" || "$ENV_FILE" == "$PROJECT_ROOT/.env.dev" ]]; then
  echo "ERROR: refusing a known dev env file; use .env.prod or an explicit production env path" >&2
  exit 1
fi

# Do not let an inherited dev value satisfy validation when the selected file
# is incomplete. Values are exported for Expo prebuild, but never printed.
unset EXPO_PUBLIC_CONVEX_URL EXPO_PUBLIC_CONVEX_SITE_URL
unset EXPO_PUBLIC_RECUERDOS_PERF
set -a
# shellcheck disable=SC1090
. "$ENV_FILE"
set +a

require_url() {
  local name="$1"
  local value="${!name:-}"
  if [[ -z "$value" ]]; then
    echo "ERROR: $name is required in $ENV_FILE" >&2
    exit 1
  fi
  if [[ "$value" != https://* || "$value" == *YOUR_* || "$value" == *REPLACE_ME* || "$value" == *localhost* || "$value" == *127.0.0.1* || "$value" == *joyous-goldfinch-620* ]]; then
    echo "ERROR: $name is missing a real HTTPS Convex URL in $ENV_FILE" >&2
    exit 1
  fi
}

require_url EXPO_PUBLIC_CONVEX_URL
require_url EXPO_PUBLIC_CONVEX_SITE_URL
if [[ "${CONVEX_DEPLOYMENT:-}" == dev:* ]]; then
  echo "ERROR: selected env declares a dev Convex deployment: $ENV_FILE" >&2
  exit 1
fi
if [[ "${CONVEX_DEPLOYMENT:-}" != prod:* ]]; then
  echo "ERROR: selected env must declare a production Convex deployment (prod:*): $ENV_FILE" >&2
  exit 1
fi

cd "$PROJECT_ROOT"
if [[ "$PERF_BASELINE" == 1 ]]; then export EXPO_PUBLIC_RECUERDOS_PERF=1; else export EXPO_PUBLIC_RECUERDOS_PERF=0; fi
echo "==> Environment: production Convex (env file: ${ENV_FILE#$PROJECT_ROOT/})"
echo "==> Install:     $([[ -n "$INSTALL_SERIAL" ]] && echo "requested on $INSTALL_SERIAL" || echo "disabled")"

if [[ -z "${ANDROID_HOME:-}" && -z "${ANDROID_SDK_ROOT:-}" ]]; then
  echo "ERROR: Android SDK not configured (set ANDROID_HOME or ANDROID_SDK_ROOT)" >&2
  exit 1
fi
if [[ -n "$INSTALL_SERIAL" ]] && ! command -v adb >/dev/null 2>&1; then
  echo "ERROR: adb is required for --install but was not found on PATH" >&2
  exit 1
fi

echo "==> npx expo prebuild -p android --no-install"
npx expo prebuild -p android --no-install
if [[ ! -x "$PROJECT_ROOT/android/gradlew" ]]; then
  echo "ERROR: Android Gradle wrapper unavailable or not executable after prebuild: android/gradlew" >&2
  exit 1
fi
echo "==> android/gradlew assembleRelease --no-daemon"
(cd "$PROJECT_ROOT/android" && ./gradlew assembleRelease --no-daemon)

APK_PATH=""
while IFS= read -r candidate; do
  if [[ -z "$APK_PATH" || "$candidate" -nt "$APK_PATH" ]]; then
    APK_PATH="$candidate"
  fi
done < <(find "$PROJECT_ROOT/android/app/build/outputs/apk" -type f -name '*.apk' -print 2>/dev/null)

if [[ -z "$APK_PATH" || ! -f "$APK_PATH" ]]; then
  echo "ERROR: release APK was not generated under android/app/build/outputs/apk" >&2
  exit 1
fi
echo "==> APK: ${APK_PATH#$PROJECT_ROOT/}"

if [[ -n "$INSTALL_SERIAL" ]]; then
  echo "==> Installing APK on adb serial: $INSTALL_SERIAL"
  adb -s "$INSTALL_SERIAL" install -r "$APK_PATH"
  echo "==> Installed: ${APK_PATH#$PROJECT_ROOT/}"
fi
