/**
 * indicator.ts — GNOME panel button + popup menu (UI layer)
 *
 * WifiIndicator is a PanelMenu.Button that:
 *   • Shows a custom signal-bar icon in the top bar
 *   • Shows configurable labels (SSID, signal %, download, upload) based on
 *     AppSettings — toggled live via the 'changed' signal
 *   • Renders a popup with signal bar, IP, BSSID, band, download, upload on click
 *   • Provides an "Open Wi-Fi Settings" action
 *
 * Custom icons are loaded from iconsDir as SVG files so they differ visually
 * from Ubuntu's default network-wireless-* symbolic icons.
 */

import GObject from 'gi://GObject';
import St from 'gi://St';
import Gio from 'gi://Gio';
import Clutter from 'gi://Clutter';

import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {
    WifiStatus,
    formatRateShort,
    type INetworkMonitor,
    type WifiState,
    type ConnectedState,
} from './networkMonitor.js';
import {type IAppSettings} from './settings.js';

// ─── Icon file names (base, without .svg) ─────────────────────────────────────

const ICON = Object.freeze({
    EXCELLENT: 'wifi-bars-excellent',
    GOOD:      'wifi-bars-good',
    OK:        'wifi-bars-ok',
    WEAK:      'wifi-bars-weak',
    NONE:      'wifi-bars-none',
    OFFLINE:   'wifi-offline',
    ACQUIRING: 'wifi-acquiring',
    DISABLED:  'wifi-disabled',
} as const);

type IconKey = (typeof ICON)[keyof typeof ICON];

// ─── Pure helpers ─────────────────────────────────────────────────────────────

function strengthToIconKey(pct: number): IconKey {
    if (pct >= 80) return ICON.EXCELLENT;
    if (pct >= 55) return ICON.GOOD;
    if (pct >= 30) return ICON.OK;
    if (pct >= 5)  return ICON.WEAK;
    return ICON.NONE;
}

/** 5-block Unicode bar + percentage, e.g. "████░  80%" */
function strengthToBar(pct: number): string {
    const filled = Math.round(pct / 20);
    return `${'█'.repeat(filled)}${'░'.repeat(5 - filled)}  ${pct}%`;
}

// ─── Clutter cast helper ──────────────────────────────────────────────────────

function actorOf(w: object): Clutter.Actor {
    return w as unknown as Clutter.Actor;
}

// ─── InfoRow — plain TypeScript, no GObject ceremony ─────────────────────────

interface InfoRow {
    readonly item: PopupMenu.PopupBaseMenuItem;
    setValue(text: string): void;
    set visible(v: boolean);
}

function createInfoRow(labelText: string): InfoRow {
    const item = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false});

    const nameLabel = new St.Label({
        text:        labelText,
        style_class: 'wifi-info-row-name',
    });
    nameLabel.y_align = Clutter.ActorAlign.CENTER;

    const valueLabel = new St.Label({
        text:        '—',
        style_class: 'wifi-info-row-value',
    });
    valueLabel.x_expand = true;
    valueLabel.x_align  = Clutter.ActorAlign.END;
    valueLabel.y_align  = Clutter.ActorAlign.CENTER;

    actorOf(item).add_child(actorOf(nameLabel));
    actorOf(item).add_child(actorOf(valueLabel));

    return {
        item,
        setValue(text: string): void { valueLabel.set_text(text); },
        set visible(v: boolean)      { item.visible = v; },
    };
}

// ─── WifiIndicator ────────────────────────────────────────────────────────────

export const WifiIndicator = GObject.registerClass(
    class WifiIndicator extends PanelMenu.Button {

        private _monitor:      INetworkMonitor;
        private _settings:     IAppSettings;
        private _iconsDir:     string;
        private _monitorSigId: number | null = null;
        private _settingsSigId: number | null = null;

        // Panel widgets
        private _panelIcon:  St.Icon;
        private _panelLabel: St.Label;

        // Popup menu items
        private _ssidHeader:  PopupMenu.PopupMenuItem;
        private _rowSignal:   InfoRow;
        private _rowIp:       InfoRow;
        private _rowBssid:    InfoRow;
        private _rowBand:     InfoRow;
        private _rowDownload: InfoRow;
        private _rowUpload:   InfoRow;

        constructor(monitor: INetworkMonitor, settings: IAppSettings, iconsDir: string) {
            super(0.0, 'Wi-Fi Info', false);
            this._monitor  = monitor;
            this._settings = settings;
            this._iconsDir = iconsDir;

            [this._panelIcon, this._panelLabel] = this._buildPanelWidget();

            [this._ssidHeader,
                this._rowSignal, this._rowIp,
                this._rowBssid, this._rowBand,
                this._rowDownload, this._rowUpload] = this._buildMenu();

            this._monitorSigId  = this._monitor.connect('wifi-changed', () => this._update());
            this._settingsSigId = this._settings.connect('changed',     () => this._update());
        }

        // ── Construction helpers ──────────────────────────────────────────────

        private _buildPanelWidget(): [St.Icon, St.Label] {
            this.y_align = Clutter.ActorAlign.CENTER;

            const box = new St.BoxLayout({
                style_class: 'panel-status-menu-box wifi-info-box',
            });
            box.y_align = Clutter.ActorAlign.CENTER;

            const icon = new St.Icon({style_class: 'system-status-icon'});
            icon.y_align = Clutter.ActorAlign.CENTER;

            const label = new St.Label({
                text:        '',
                style_class: 'wifi-info-panel-label',
            });
            label.y_align = Clutter.ActorAlign.CENTER;

            actorOf(box).add_child(actorOf(icon));
            actorOf(box).add_child(actorOf(label));
            actorOf(this).add_child(actorOf(box));

            return [icon, label];
        }

        private _buildMenu(): [
            PopupMenu.PopupMenuItem,
            InfoRow, InfoRow, InfoRow, InfoRow, InfoRow, InfoRow,
        ] {
            const ssidHeader = new PopupMenu.PopupMenuItem('', {
                reactive: false, can_focus: false,
            });
            ssidHeader.label.add_style_class_name('wifi-info-ssid-header');
            this.menu.addMenuItem(ssidHeader);

            this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

            const rowSignal   = createInfoRow('Signal');
            const rowIp       = createInfoRow('IP Address');
            const rowBssid    = createInfoRow('BSSID');
            const rowBand     = createInfoRow('Band');
            const rowDownload = createInfoRow('Download');
            const rowUpload   = createInfoRow('Upload');

            this.menu.addMenuItem(rowSignal.item);
            this.menu.addMenuItem(rowIp.item);
            this.menu.addMenuItem(rowBssid.item);
            this.menu.addMenuItem(rowBand.item);
            this.menu.addMenuItem(rowDownload.item);
            this.menu.addMenuItem(rowUpload.item);

            this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

            const settingsItem = new PopupMenu.PopupMenuItem('Open Wi-Fi Settings');
            settingsItem.connect('activate', () => {
                this.menu.close();
                this._openWifiSettings();
            });
            this.menu.addMenuItem(settingsItem);

            const openAppItem = new PopupMenu.PopupMenuItem('Open App');
            openAppItem.connect('activate', () => {
                this.menu.close();
                this._openApp();
            });
            this.menu.addMenuItem(openAppItem);

            const closeItem = new PopupMenu.PopupMenuItem('Hide from Panel');
            closeItem.connect('activate', () => {
                this.menu.close();
                actorOf(this).hide();
            });
            this.menu.addMenuItem(closeItem);

            return [ssidHeader, rowSignal, rowIp, rowBssid, rowBand, rowDownload, rowUpload];
        }

        // ── Rendering ─────────────────────────────────────────────────────────

        private _update(): void {
            const state: WifiState = this._monitor.getState();
            switch (state.status) {
            case WifiStatus.CONNECTED:    this._renderConnected(state);  break;
            case WifiStatus.CONNECTING:   this._renderConnecting();      break;
            case WifiStatus.DISCONNECTED: this._renderDisconnected();    break;
            default:                      this._renderUnavailable();
            }
        }

        private _renderConnected(state: ConnectedState): void {
            this._setPanelIcon(strengthToIconKey(state.strength));
            this._panelLabel.set_text(this._buildPanelText(state));
            this.accessible_name = `Wi-Fi: ${state.ssid} — ${state.strength}%`;

            this._ssidHeader.label.set_text(state.ssid);
            this._rowSignal.setValue(strengthToBar(state.strength));
            this._rowIp.setValue(state.ip);
            this._rowBssid.setValue(state.bssid);
            this._rowBand.setValue(`${state.band}  (${state.frequency} MHz)`);
            this._rowDownload.setValue(`↓ ${formatRateShort(state.rxRate)}/s`);
            this._rowUpload.setValue(`↑ ${formatRateShort(state.txRate)}/s`);

            this._setInfoRowsVisible(true);
        }

        private _renderConnecting(): void {
            this._setPanelIcon(ICON.ACQUIRING);
            this._panelLabel.set_text('Connecting…');
            this.accessible_name = 'Wi-Fi: connecting';

            this._ssidHeader.label.set_text('Connecting…');
            this._rowSignal.setValue('—');
            this._rowIp.setValue('—');
            this._rowBssid.setValue('—');
            this._rowBand.setValue('—');
            this._rowDownload.setValue('—');
            this._rowUpload.setValue('—');

            this._setInfoRowsVisible(true);
        }

        private _renderDisconnected(): void {
            this._setPanelIcon(ICON.OFFLINE);
            this._panelLabel.set_text('');
            this.accessible_name = 'Wi-Fi: disconnected';

            this._ssidHeader.label.set_text('Not Connected');
            this._setInfoRowsVisible(false);
        }

        private _renderUnavailable(): void {
            this._setPanelIcon(ICON.DISABLED);
            this._panelLabel.set_text('');
            this.accessible_name = 'Wi-Fi: unavailable';

            this._ssidHeader.label.set_text('Wi-Fi Unavailable');
            this._setInfoRowsVisible(false);
        }

        // ── Helpers ───────────────────────────────────────────────────────────

        /** Build the space-separated label text based on current settings. */
        private _buildPanelText(state: ConnectedState): string {
            const parts: string[] = [];
            if (this._settings.showSsid)     parts.push(state.ssid);
            if (this._settings.showSignal)   parts.push(`${state.strength}%`);
            if (this._settings.showDownload) parts.push(`↓${formatRateShort(state.rxRate)}/s`);
            if (this._settings.showUpload)   parts.push(`↑${formatRateShort(state.txRate)}/s`);
            return parts.join('  ');
        }

        private _setPanelIcon(iconKey: IconKey): void {
            const file = Gio.File.new_for_path(`${this._iconsDir}/${iconKey}.svg`);
            this._panelIcon.set_gicon(new Gio.FileIcon({file}));
        }

        private _setInfoRowsVisible(visible: boolean): void {
            this._rowSignal.visible   = visible;
            this._rowIp.visible       = visible;
            this._rowBssid.visible    = visible;
            this._rowBand.visible     = visible;
            this._rowDownload.visible = visible;
            this._rowUpload.visible   = visible;
        }

        private _openWifiSettings(): void {
            try {
                Gio.Subprocess.new(
                    ['gnome-control-center', 'wifi'],
                    Gio.SubprocessFlags.NONE,
                );
            } catch (e) {
                console.error('[wifi-info] Could not open Wi-Fi settings:', (e as Error).message);
            }
        }

        private _openApp(): void {
            try {
                Gio.Subprocess.new(
                    ['gtk-launch', 'wifi-info'],
                    Gio.SubprocessFlags.NONE,
                );
            } catch (e) {
                console.error('[wifi-info] Could not open app:', (e as Error).message);
            }
        }

        // ── Cleanup ───────────────────────────────────────────────────────────

        override destroy(): void {
            if (this._monitorSigId !== null) {
                this._monitor.disconnect(this._monitorSigId);
                this._monitorSigId = null;
            }
            if (this._settingsSigId !== null) {
                this._settings.disconnect(this._settingsSigId);
                this._settingsSigId = null;
            }
            super.destroy();
        }
    }
);

export type WifiIndicatorInstance = InstanceType<typeof WifiIndicator>;
