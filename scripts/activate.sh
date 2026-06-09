#!/usr/bin/env bash
# activate.sh — enable wifi-info after a fresh login
# Run this script once after you log back in.

set -euo pipefail

UUID="wifi-info@daotuanbk.github.com"

echo "Enabling extension: $UUID"
gnome-extensions enable "$UUID"

# Verify
STATE=$(gnome-extensions show "$UUID" 2>/dev/null | grep -i "State:" | awk '{print $2}')
echo "Extension state: ${STATE:-unknown}"

if [[ "$STATE" == "ENABLED" ]]; then
    echo "✓ Extension is running — look for the Wi-Fi icon in your top bar."
else
    echo "Note: if the extension is not visible yet, try Alt+F2 → 'r' (X11)"
    echo "      or log out and log back in (Wayland)."
fi
