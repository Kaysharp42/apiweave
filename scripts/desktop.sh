#!/usr/bin/env bash
# Build/run the APIWeave desktop (Electron) app on Linux/macOS.
#   ./scripts/desktop.sh          # dev: build and run from source
#   ./scripts/desktop.sh build    # dev: packaged app in app/release, not an installer
#   ./scripts/desktop.sh release  # the installers users get; they open the real profile
#
# dev and build keep their database and settings in app/.dev-profile, so they
# never touch the installed app and go away with the checkout.
#
# Single-process Electron app — everything runs inside the Electron process.
set -euo pipefail

cmd="${1:-dev}"
repo="$(cd "$(dirname "$0")/.." && pwd)"
app="$repo/app"

[ -d "$app/node_modules" ] || npm --prefix "$app" install

case "$cmd" in
  dev)
    npm --prefix "$app" run dev
    ;;
  build)
    npm --prefix "$app" run build
    ;;
  release)
    npm --prefix "$app" run build:release
    ;;
  *) echo "usage: $0 [dev|build|release]" >&2; exit 2 ;;
esac
