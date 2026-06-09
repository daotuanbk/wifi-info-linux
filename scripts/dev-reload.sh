#!/usr/bin/env bash
# dev-reload.sh — rebuild and hot-reload an already-running extension
# Works after the first activation (the shell already knows the UUID).

set -euo pipefail

UUID="wifi-info@daotuanbk.github.com"
EXT_DIR="$HOME/.local/share/gnome-shell/extensions/$UUID"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"

echo "Building..."
cd "$PROJECT_DIR"
npm run build

echo "Copying to extension directory..."
cp -r dist/. "$EXT_DIR/"

echo "Reloading extension via D-Bus..."
gdbus call --session \
  --dest org.gnome.Shell \
  --object-path /org/gnome/Shell \
  --method org.gnome.Shell.Extensions.DisableExtension "$UUID" > /dev/null

sleep 0.3

gdbus call --session \
  --dest org.gnome.Shell \
  --object-path /org/gnome/Shell \
  --method org.gnome.Shell.Extensions.EnableExtension "$UUID"

echo "Done. Extension reloaded."
