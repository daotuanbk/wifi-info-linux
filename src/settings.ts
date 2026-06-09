/**
 * settings.ts — Panel display preferences
 *
 * Persists four booleans to ~/.config/wifi-info/settings.json.
 * Emits 'changed' whenever any value changes (local set or external reload).
 * Call startWatching() in the GNOME extension so live edits from the standalone
 * app are picked up without restarting the shell.
 */

import GObject from 'gi://GObject';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

// ─── File paths ───────────────────────────────────────────────────────────────

const CONFIG_DIR  = GLib.build_filenamev([GLib.get_user_config_dir(), 'wifi-info']);
const CONFIG_FILE = GLib.build_filenamev([CONFIG_DIR, 'settings.json']);

// ─── Public interface ─────────────────────────────────────────────────────────

export interface IAppSettings {
    connect(signal: 'changed', callback: () => void): number;
    disconnect(id: number): void;
    readonly showSsid:      boolean;
    readonly showSignal:    boolean;
    readonly showDownload:  boolean;
    readonly showUpload:    boolean;
    readonly showTrayIcon:  boolean;
    load(): void;
    startWatching(): void;
    stopWatching(): void;
}

// ─── Settings schema ──────────────────────────────────────────────────────────

interface PanelSettings {
    showSsid:      boolean;
    showSignal:    boolean;
    showDownload:  boolean;
    showUpload:    boolean;
    showTrayIcon:  boolean;
}

const DEFAULTS: PanelSettings = {
    showSsid:      true,
    showSignal:    true,
    showDownload:  false,
    showUpload:    false,
    showTrayIcon:  true,
};

// ─── Implementation ───────────────────────────────────────────────────────────

export const AppSettings = GObject.registerClass(
    { Signals: { 'changed': {} } },
    class AppSettings extends GObject.Object implements IAppSettings {

        private _d: PanelSettings            = {...DEFAULTS};
        private _fileMonitor: Gio.FileMonitor | null = null;
        private _fileMonitorId: number       | null = null;
        // Prevents re-loading a file we just wrote ourselves
        private _skipNextChange              = false;

        // ── Load ──────────────────────────────────────────────────────────────

        load(): void {
            const prev = JSON.stringify(this._d);
            try {
                const [ok, bytes] = GLib.file_get_contents(CONFIG_FILE);
                if (ok) {
                    let str = '';
                    const arr = bytes as unknown as Uint8Array;
                    for (let i = 0; i < arr.length; i++) {
                        if (arr[i] === 0) break;
                        str += String.fromCharCode(arr[i]);
                    }
                    const parsed = JSON.parse(str) as Partial<PanelSettings>;
                    this._d = {...DEFAULTS, ...parsed};
                }
            } catch {
                this._d = {...DEFAULTS};
            }
            if (JSON.stringify(this._d) !== prev)
                this.emit('changed');
        }

        // ── Save ──────────────────────────────────────────────────────────────

        private _save(): void {
            this._skipNextChange = true;
            try {
                GLib.mkdir_with_parents(CONFIG_DIR, 0o755);
                const json = JSON.stringify(this._d, null, 2);
                const bytes = new Uint8Array(json.length);
                for (let i = 0; i < json.length; i++)
                    bytes[i] = json.charCodeAt(i) & 0xFF;

                const file   = Gio.File.new_for_path(CONFIG_FILE);
                const stream = file.replace(null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, null);
                stream.write_all(bytes, null);
                stream.close(null);
            } catch (e) {
                this._skipNextChange = false;
                console.error('[wifi-info] Failed to save settings:', (e as Error).message);
            }
        }

        // ── File watcher (used by the GNOME extension) ────────────────────────

        startWatching(): void {
            try {
                const file = Gio.File.new_for_path(CONFIG_FILE);
                this._fileMonitor   = file.monitor_file(Gio.FileMonitorFlags.NONE, null);
                this._fileMonitorId = this._fileMonitor.connect('changed', () => {
                    if (this._skipNextChange) { this._skipNextChange = false; return; }
                    // Debounce: wait 150 ms so the writer has flushed
                    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 150, () => {
                        this.load();
                        return GLib.SOURCE_REMOVE;
                    });
                });
            } catch (e) {
                console.warn('[wifi-info] Cannot watch settings file:', (e as Error).message);
            }
        }

        stopWatching(): void {
            if (this._fileMonitor !== null && this._fileMonitorId !== null) {
                this._fileMonitor.disconnect(this._fileMonitorId);
                this._fileMonitor.cancel();
            }
            this._fileMonitor   = null;
            this._fileMonitorId = null;
        }

        // ── Getters ───────────────────────────────────────────────────────────

        get showSsid():      boolean { return this._d.showSsid; }
        get showSignal():    boolean { return this._d.showSignal; }
        get showDownload():  boolean { return this._d.showDownload; }
        get showUpload():    boolean { return this._d.showUpload; }
        get showTrayIcon():  boolean { return this._d.showTrayIcon; }

        // ── Setters (standalone app only) ─────────────────────────────────────

        set showSsid(v: boolean)      { this._d.showSsid = v;      this._save(); this.emit('changed'); }
        set showSignal(v: boolean)    { this._d.showSignal = v;    this._save(); this.emit('changed'); }
        set showDownload(v: boolean)  { this._d.showDownload = v;  this._save(); this.emit('changed'); }
        set showUpload(v: boolean)    { this._d.showUpload = v;    this._save(); this.emit('changed'); }
        set showTrayIcon(v: boolean)  { this._d.showTrayIcon = v;  this._save(); this.emit('changed'); }
    }
);

export type AppSettingsInstance = InstanceType<typeof AppSettings>;
