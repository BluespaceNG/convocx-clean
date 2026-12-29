#!/usr/bin/env bash
# Enforce the Skylos gate before pushing to GitHub.
# Scans stay local: --no-upload is intentional and never remove it.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

if ! command -v skylos >/dev/null 2>&1; then
  cat >&2 <<'EOF'
ERROR: Skylos is required before pushing, but the `skylos` command was not found.

Install Skylos 5.14.0 (the version this repository's gate policy targets):
  python3 -m pip install --user "skylos==5.14.0"

Then rerun the push. To (re)install the pre-push hook:
  bash scripts/install-skylos-hook.sh
EOF
  exit 1
fi

exec skylos . \
  --danger \
  --secrets \
  --quality \
  --ai-defects \
  --no-upload \
  --gate \
  --format concise \
  "$@"
