#!/usr/bin/env bash
# CI and local macOS gate. Mirrors verify-windows.ps1.
# --only web|ui|rust runs one part; macos.yml runs the three side by side.
# DACHSTERM_UI_SHARD=1/3 runs that share of the UI tests.
set -euo pipefail

package=0
only=all
while [ "$#" -gt 0 ]; do
  case "$1" in
    --package) package=1 ;;
    --only)
      shift
      only="${1:-}"
      case "$only" in
        web | ui | rust) ;;
        *)
          echo "--only takes web, ui or rust" >&2
          exit 2
          ;;
      esac
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 2
      ;;
  esac
  shift
done
runs() { [ "$only" = all ] || [ "$only" = "$1" ]; }

cd "$(dirname "$0")/.."
export PATH="$HOME/.cargo/bin:$PATH"

node scripts/trim-build-cache.mjs
if runs web; then
  npm run typecheck
  npm run lint
  npm run format:check
  npm test
  npm run build
  node scripts/audit-npm.mjs
fi
if runs ui; then
  npm run test:ui -- --workers=2 ${DACHSTERM_UI_SHARD:+--shard="$DACHSTERM_UI_SHARD"}
fi
if runs rust; then
  cargo fmt --all --check
  cargo clippy --workspace --all-targets --locked -- -D warnings
  cargo test --workspace --locked
  node scripts/audit-dependencies.mjs
  node scripts/generate-notices.mjs
fi

if [ "$package" -eq 1 ]; then
  npm run tauri -- build --debug --bundles app
fi

echo 'PASS requested automatic checks. Mac device checks remain separate.'
