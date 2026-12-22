#!/usr/bin/env bash
# CI and local macOS gate. Mirrors verify-windows.ps1.
# --only web|ui|rust runs one part; macos.yml runs the three side by side.
# --native adds the checks in the built app (Docker needed). Its window stays invisible and does
# not take the focus; a test login is kept in the login Keychain while test:native runs.
# DACHSTERM_UI_SHARD=1/3 runs that share of the UI tests.
set -euo pipefail

package=0
native=0
only=all
while [ "$#" -gt 0 ]; do
  case "$1" in
    --package) package=1 ;;
    --native) native=1 ;;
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

if [ "$native" -eq 1 ]; then
  # Builds the app the checks after it use.
  npm run test:native
  for check in test:native:edit test:native:language test:named-workspace:ssh test:git-diff:ssh \
    test:ssh-key test:session-log test:import-detect test:network-base test:port-tools \
    test:git-settings test:git-diff test:git-start test:git-lines test:file-tab test:file-preview \
    test:document-editor test:mac-page test:named-workspace test:last-work test:folder-favorites \
    test:app-resources test:api-native test:local-close test:local-agent test:agent-hooks test:agent-channel \
    test:agent-monitor:ssh test:agent-channel:ssh test:install-location; do
    npm run "$check"
  done
  npm run test:api-ssh -- --reuse-build
  for check in workspace local maintenance agent-monitor; do
    node "scripts/test-$check-native.mjs"
  done
  node scripts/run-ftp.mjs --native
  npm run probe:ftp-hidden -- --reuse-build
  # Set before `up`, so that a failed start or check leaves no container running either.
  trap 'npm run connect:fixture -- down' EXIT
  npm run connect:fixture -- up
  npm run test:connect
  trap - EXIT
  npm run connect:fixture -- down
fi
if [ "$package" -eq 1 ]; then
  npm run tauri -- build --debug --bundles app
fi

echo 'PASS requested automatic checks. Mac device checks remain separate.'
