# Wi-Fi Info

Displays Wi-Fi SSID, signal strength, IP address, and live upload/download rates in the GNOME top bar. Ships as both a **GNOME Shell extension** and a **standalone GTK4 app**.

Uses NetworkManager D-Bus signals — no polling for connection state.

## Features

- SSID, signal percentage, IP address in the panel label
- Live Rx/Tx rates (polled from `/sys/class/net/<iface>/statistics/` every 2 s)
- Configurable: toggle each display element independently
- Custom signal-bar icons (vertical bars, not the default GNOME semicircles)
- Settings written by the GTK4 app are picked up by the extension without a shell restart

## Requirements

- GNOME Shell 45, 46, or 47
- GJS (comes with GNOME)
- NetworkManager
- Node.js + npm (build only)

## Quick start

```bash
npm install
npm run build
```

### Run as standalone GTK4 app

```bash
npm run start
```

To add a launcher and GNOME Activities entry:

```bash
npm run install-app   # installs ~/.local/bin/wifi-info and a .desktop file
```

### Install as GNOME Shell extension

```bash
npm run pack-ext      # creates wifi-info@daotuanbk.github.com.zip
npm run install-ext   # installs the zip via gnome-extensions
```

After install, either log out and back in, or run:

```bash
bash scripts/activate.sh
```

## Development

```bash
npm run watch         # incremental TypeScript compile (no asset copy)
bash scripts/dev-reload.sh   # rebuild + hot-reload the running extension
```

`dev-reload.sh` disables and re-enables the extension over D-Bus — no full shell restart needed.

## Architecture

Two runtimes share the same TypeScript source in `src/`:

| Runtime | Entry point | Host | Tray/Panel |
|---|---|---|---|
| Standalone GTK4 app | `src/app.ts` | `gjs -m` | `StatusNotifier` D-Bus SNI |
| GNOME Shell extension | `src/extension.ts` | GNOME Shell | `WifiIndicator` St panel button |

Both consume `NetworkMonitor` and `AppSettings`; only the entry points differ.

### Module overview

- **`networkMonitor.ts`** — wraps `NM.Client`, emits `wifi-changed`, polls traffic stats
- **`settings.ts`** — persists four display toggles to `~/.config/wifi-info/settings.json`; file-watches for cross-runtime updates
- **`indicator.ts`** — GNOME Shell panel button (St widgets)
- **`window.ts`** — GTK4 + Libadwaita preferences window
- **`statusNotifier.ts`** — D-Bus SNI tray icon for the standalone app
- **`extension.ts`** — GNOME 45+ extension lifecycle (`enable` / `disable`)
- **`app.ts`** — GTK4 app lifecycle, single-instance enforcement

## Project structure

```
src/          TypeScript source
dist/         Compiled output (git-ignored)
icons/        Custom SVG icons (copied to dist/ on build)
scripts/      Shell helpers (install, activate, dev-reload)
metadata.json GNOME extension manifest
stylesheet.css Extension panel styles
```

## License

MIT
