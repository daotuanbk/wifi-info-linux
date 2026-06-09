/**
 * app.ts — standalone GTK4 / Libadwaita application entry point
 *
 * Architecture:
 *   • StatusNotifier: D-Bus tray icon (ubuntu-appindicators)
 *   • GTK4 window: full details + panel-display settings toggles
 *   • NetworkMonitor: shared data source
 *   • AppSettings: panel preferences, persisted to ~/.config/wifi-info/settings.json
 *
 * Icons are loaded from the `icons/` directory that sits next to the compiled
 * JS files in dist/, giving a visual style different from Ubuntu's defaults.
 */

import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {NetworkMonitor, type INetworkMonitor} from './networkMonitor.js';
import {StatusNotifier} from './statusNotifier.js';
import {AppSettings, type AppSettingsInstance} from './settings.js';
import {createWifiWindow} from './window.js';

// ─── Resolve icons directory (sibling of this compiled file) ─────────────────

const _scriptDir = GLib.path_get_dirname((import.meta as {url: string}).url.slice(7));
const ICONS_DIR  = `${_scriptDir}/icons`;

// ─── Application ─────────────────────────────────────────────────────────────

const app = new Adw.Application({
    application_id: 'com.github.daotuanbk.wifi-info',
    flags: Gio.ApplicationFlags.DEFAULT_FLAGS,
});

let monitor:   INetworkMonitor | null       = null;
let notifier:  StatusNotifier  | null       = null;
let settings:  AppSettingsInstance | null   = null;
let win:       Adw.ApplicationWindow | null = null;

function toggleWindow(): void {
    if (win === null) return;
    if (win.get_visible()) win.hide();
    else                   win.present();
}

function applyTrayIcon(): void {
    if (settings === null || monitor === null) return;
    if (settings.showTrayIcon && notifier === null) {
        notifier = new StatusNotifier(monitor, toggleWindow, () => app.quit());
        notifier.start();
    } else if (!settings.showTrayIcon && notifier !== null) {
        notifier.destroy();
        notifier = null;
    }
}

app.connect('activate', () => {
    if (win !== null) { win.present(); return; }

    settings = new AppSettings() as unknown as AppSettingsInstance;
    settings.load();

    monitor = new NetworkMonitor() as unknown as INetworkMonitor;

    win = createWifiWindow(app, monitor, settings, ICONS_DIR);

    monitor.start();
    applyTrayIcon();

    settings.connect('changed', applyTrayIcon);
});

app.connect('shutdown', () => {
    notifier?.destroy();
    notifier = null;
    monitor?.destroy();
    monitor  = null;
    settings = null;
    win      = null;
});

app.run(ARGV);
