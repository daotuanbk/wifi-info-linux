# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run build          # TypeScript compile → dist/ + copy metadata.json, stylesheet.css, icons/
npm run start          # build + run standalone GTK4 app via gjs
npm run watch          # tsc --watch (incremental, no asset copy)
npm run clean          # rm -rf dist/
npm run pack-ext       # zip GNOME extension into wifi-info@daotuanbk.github.com.zip
npm run install-app    # install launcher + desktop entry to ~/.local (run after build)
npm run install-ext    # gnome-extensions install --force (run after pack-ext)

# Hot-reload extension during development (already installed and activated):
bash scripts/dev-reload.sh

# First-time extension activation after install-ext:
bash scripts/activate.sh
```

There are no tests in this project.

## Architecture

This repo ships two runtimes from the same TypeScript source in `src/`:

| Runtime | Entry | Host | Tray/Panel |
|---------|-------|------|-----------|
| **Standalone GTK4 app** | `src/app.ts` → `dist/app.js` | `gjs -m` | `StatusNotifier` D-Bus SNI |
| **GNOME Shell extension** | `src/extension.ts` → `dist/extension.js` | GNOME Shell | `WifiIndicator` St panel button |

Both runtimes share `NetworkMonitor` and `AppSettings` — no module is runtime-exclusive except the two entry points.

### Module responsibilities

**`networkMonitor.ts`** — Only module that touches NetworkManager.
- Wraps `NM.Client` and translates raw NM signals into one upward signal `'wifi-changed'`.
- Polls `/sys/class/net/<iface>/statistics/` every 2 s for `rxRate`/`txRate` (bytes/sec).
- Exports `formatRate(bps)` (full, e.g. "2.30 MB/s") and `formatRateShort(bps)` (compact, e.g. "2.3M") for UI use.
- Consumers call `getState()` for a typed snapshot; they never talk to NM directly.

**`settings.ts`** — Panel display preferences.
- Persists four booleans to `~/.config/wifi-info/settings.json`.
- Emits `'changed'` whenever a value changes (via setter or external file reload).
- `startWatching()` / `stopWatching()` — Gio.FileMonitor used by the **extension** to react to settings saved by the standalone app without restarting the shell.

**`indicator.ts`** — GNOME Shell extension panel button (St widgets, PanelMenu.Button).
- Reads settings to build the panel label: `SSID  85%  ↓2.3M/s  ↑0.5K/s` (items toggled independently).
- Loads icons as `Gio.FileIcon` from `<extension.path>/icons/*.svg` — custom signal-bar SVGs, not Ubuntu's default `network-wireless-*-symbolic` themed icons.
- Subscribes to both `'wifi-changed'` and settings `'changed'`; re-renders on either.

**`window.ts`** — GTK4 + Libadwaita application window (factory function, not a GObject subclass).
- Two `Adw.PreferencesGroup`: **Network Details** (live read-only data) and **Panel Display** (4 `Adw.SwitchRow` toggles that write directly to `AppSettings`).
- Icons loaded the same way as `indicator.ts` — `Gio.FileIcon` from `iconsDir`.

**`statusNotifier.ts`** — D-Bus tray icon for the standalone app.
- Implements `org.kde.StatusNotifierItem` + `com.canonical.dbusmenu` directly (no libayatana — GTK3 and GTK4 cannot coexist in the same process).
- Uses Ubuntu's themed icon names (`network-wireless-signal-*-symbolic`) since SNI's `IconName` property expects a themed name.

**`extension.ts`** — GNOME 45+ extension lifecycle.
- `enable()`: creates `AppSettings` (load + startWatching), `NetworkMonitor`, `WifiIndicator`; inserts into right panel at position 0.
- `disable()`: destroys in reverse order; calls `stopWatching()` on settings.

**`app.ts`** — GTK4 app lifecycle.
- Derives `iconsDir` from `import.meta.url` (the compiled script's own directory) so icons work regardless of working directory.
- Single-instance: second `activate` call re-presents the existing window.

### Custom icons

`icons/*.svg` — Signal-bar style (8 files: `wifi-bars-{excellent,good,ok,weak,none}`, `wifi-{offline,acquiring,disabled}`). Built to `dist/icons/` by the build script and included in the extension zip. The visual style (vertical bars) deliberately differs from Ubuntu's default semicircle arcs.

### GObject / TypeScript notes

- `GObject.registerClass` returns `RegisteredPrototype<T>`. Cast instances with `as unknown as MyType` when assigning to typed variables (see `app.ts`).
- `St.Widget` inherits from `Clutter.Actor` at runtime but `@girs/st-15` doesn't re-declare `add_child`. Use the local `actorOf(w)` helper in `indicator.ts`.
- The `INetworkMonitor` and `IAppSettings` interfaces decouple consumers from GObject internals — prefer these over the concrete class types in function signatures.
- `tsconfig.json` targets ES2022 modules. `import.meta` is available; access `url` via `(import.meta as {url: string}).url` to satisfy the `@girs/gjs` type environment.
