#!/usr/bin/env bash
# Install the tracked Skylos pre-push hook into this clone's .git/hooks.
# The hook blocks `git push` unless the local Skylos gate passes.
set -euo pipefail

ROOT="$(git rev-parse --show-toplevel)"
cd "$ROOT"

HOOK_DIR="$(git rev-parse --git-path hooks)"
case "$HOOK_DIR" in
  /*) ;;
  *) HOOK_DIR="$ROOT/$HOOK_DIR" ;;
esac
mkdir -p "$HOOK_DIR"

SOURCE="$ROOT/.githooks/pre-push"
TARGET="$HOOK_DIR/pre-push"
MARKER="skylos-pre-push-hook"

if [ ! -f "$SOURCE" ]; then
  echo "ERROR: missing tracked hook template: $SOURCE" >&2
  exit 1
fi

if [ -f "$TARGET" ] && ! grep -q "$MARKER" "$TARGET"; then
  BACKUP="$TARGET.bak.$(date +%Y%m%d%H%M%S)"
  cp "$TARGET" "$BACKUP"
  echo "Backed up existing pre-push hook to $BACKUP"
fi

cp "$SOURCE" "$TARGET"
chmod +x "$TARGET"
echo "Installed Skylos pre-push hook at $TARGET"
