/**
 * networkMonitor.ts — D-Bus / NetworkManager layer
 *
 * Wraps NM.Client and translates raw NM signals into one upward GObject
 * signal ('wifi-changed').  Callers read the current state snapshot via
 * getState() — they never talk to NM directly.
 *
 * Signal chain (no polling):
 *   NM.Client  (notify::active-connections, notify::wireless-enabled, …)
 *     └─ NM.DeviceWifi  (notify::state, notify::active-access-point)
 *          └─ NM.AccessPoint  (notify::strength)
 *               └─ NetworkMonitor  'wifi-changed'
 */

import GObject from 'gi://GObject';
import GLib from 'gi://GLib';
import NM from 'gi://NM';

// ─── Public types ─────────────────────────────────────────────────────────────

export const WifiStatus = Object.freeze({
    UNAVAILABLE:  'unavailable',
    DISCONNECTED: 'disconnected',
    CONNECTING:   'connecting',
    CONNECTED:    'connected',
} as const);

export type WifiStatusValue = (typeof WifiStatus)[keyof typeof WifiStatus];

/** Full state when the radio is associated to an AP. */
export interface ConnectedState {
    readonly status:    typeof WifiStatus.CONNECTED;
    readonly ssid:      string;
    readonly strength:  number;   // 0–100
    readonly bssid:     string;
    readonly ip:        string;   // IPv4, may be "Obtaining…"
    readonly band:      string;   // "2.4 GHz" | "5 GHz" | "6 GHz (Wi-Fi 6E)"
    readonly frequency: number;   // MHz
    readonly rxRate:    number;   // bytes/sec (download)
    readonly txRate:    number;   // bytes/sec (upload)
}

/** Format a bytes/sec rate for display. */
export function formatRate(bytesPerSec: number): string {
    if (bytesPerSec < 1024)         return `${bytesPerSec.toFixed(0)} B/s`;
    if (bytesPerSec < 1024 * 1024)  return `${(bytesPerSec / 1024).toFixed(1)} KB/s`;
    return `${(bytesPerSec / (1024 * 1024)).toFixed(2)} MB/s`;
}

/** Compact rate for panel labels: "2.3M", "456K", "12B" */
export function formatRateShort(bytesPerSec: number): string {
    if (bytesPerSec >= 1024 * 1024) return `${(bytesPerSec / (1024 * 1024)).toFixed(1)}M`;
    if (bytesPerSec >= 1024)        return `${(bytesPerSec / 1024).toFixed(0)}K`;
    return `${Math.round(bytesPerSec)}B`;
}

// Read a uint from a sysfs file without TextDecoder (parses ASCII digits directly)
function readSysUint(path: string): number {
    const [ok, data] = GLib.file_get_contents(path);
    if (!ok) return 0;
    let n = 0;
    for (const b of data) {
        if (b >= 48 && b <= 57) n = n * 10 + (b - 48);
        else break;
    }
    return n;
}

/** State for all non-connected cases. */
export interface OtherState {
    readonly status:
        | typeof WifiStatus.UNAVAILABLE
        | typeof WifiStatus.DISCONNECTED
        | typeof WifiStatus.CONNECTING;
}

export type WifiState = ConnectedState | OtherState;

/**
 * Interface consumed by the indicator.
 * Using an interface keeps indicator.ts decoupled from GObject internals.
 */
export interface INetworkMonitor {
    start(): void;
    destroy(): void;
    connect(signal: 'wifi-changed', callback: () => void): number;
    disconnect(id: number): void;
    getState(): WifiState;
}

// ─── Implementation ───────────────────────────────────────────────────────────

/**
 * GObject subclass so GNOME Shell can own it and we can emit typed signals.
 * The exported interface `INetworkMonitor` is what consumers should type
 * against; using that keeps indicator.ts free of GObject ceremony.
 */
export const NetworkMonitor = GObject.registerClass(
    {
        Signals: {
            'wifi-changed': {},
        },
    },
    class NetworkMonitor extends GObject.Object implements INetworkMonitor {

        private _client:      NM.Client      | null = null;
        private _wifiDevice:  NM.DeviceWifi  | null = null;
        private _activeAp:    NM.AccessPoint | null = null;

        private _clientSignals: number[] = [];
        private _deviceSignals: number[] = [];
        private _apSignals:     number[] = [];

        // Traffic rate polling (2 s interval via GLib timer; reads /sys/class/net/)
        private _trafficTimer:  number | null = null;
        private _prevRxBytes  = 0;
        private _prevTxBytes  = 0;
        private _prevTime     = 0;   // GLib.get_monotonic_time() in µs; 0 = uninitialised
        private _rxRate       = 0;   // bytes/sec
        private _txRate       = 0;   // bytes/sec

        // ── Lifecycle ─────────────────────────────────────────────────────────

        /**
         * Synchronously initialise NM.Client and subscribe to signals.
         * Call this after connecting a 'wifi-changed' listener so the first
         * emission lands on a ready consumer.
         */
        start(): void {
            try {
                this._client = NM.Client.new(null);
            } catch (e) {
                console.error('[wifi-info] Failed to create NM.Client:', (e as Error).message);
                return;
            }

            this._clientSignals.push(
                this._client.connect('notify::active-connections',
                    () => this._onTopLevelChange()),
                this._client.connect('notify::wireless-enabled',
                    () => this._onTopLevelChange()),
                this._client.connect('device-added',
                    () => this._onTopLevelChange()),
                this._client.connect('device-removed',
                    () => this._onTopLevelChange()),
            );

            this._onTopLevelChange();

            this._trafficTimer = GLib.timeout_add(
                GLib.PRIORITY_DEFAULT_IDLE,
                2000,
                () => this._pollTraffic(),
            );
        }

        destroy(): void {
            if (this._trafficTimer !== null) {
                GLib.source_remove(this._trafficTimer);
                this._trafficTimer = null;
            }

            this._disconnectApSignals();
            this._disconnectDeviceSignals();

            if (this._client !== null) {
                for (const id of this._clientSignals)
                    this._client.disconnect(id);
            }

            this._clientSignals = [];
            this._client        = null;
            this._wifiDevice    = null;
            this._activeAp      = null;
        }

        private _pollTraffic(): boolean {
            const iface = this._wifiDevice?.get_iface() ?? null;
            const state = this._wifiDevice?.get_state();

            if (iface === null || state !== NM.DeviceState.ACTIVATED) {
                // Not connected — zero out rates and signal only if they changed
                if (this._rxRate !== 0 || this._txRate !== 0) {
                    this._rxRate  = 0;
                    this._txRate  = 0;
                    this._prevTime = 0;
                    this.emit('wifi-changed');
                }
                return true; // GLib.SOURCE_CONTINUE
            }

            const rx  = readSysUint(`/sys/class/net/${iface}/statistics/rx_bytes`);
            const tx  = readSysUint(`/sys/class/net/${iface}/statistics/tx_bytes`);
            const now = GLib.get_monotonic_time();

            if (this._prevTime === 0) {
                // First sample after a (re)connect — just record baseline
                this._prevRxBytes = rx;
                this._prevTxBytes = tx;
                this._prevTime    = now;
                return true;
            }

            const elapsed = (now - this._prevTime) / 1_000_000; // µs → seconds
            if (elapsed > 0) {
                this._rxRate = Math.max(0, rx - this._prevRxBytes) / elapsed;
                this._txRate = Math.max(0, tx - this._prevTxBytes) / elapsed;
            }

            this._prevRxBytes = rx;
            this._prevTxBytes = tx;
            this._prevTime    = now;

            this.emit('wifi-changed');
            return true;
        }

        // ── Internal handlers ─────────────────────────────────────────────────

        private _onTopLevelChange(): void {
            this._refreshWifiDevice();
            this.emit('wifi-changed');
        }

        private _onDeviceStateChanged(): void {
            this._refreshActiveAp();
            this.emit('wifi-changed');
        }

        private _onActiveApChanged(): void {
            this._refreshActiveAp();
            this.emit('wifi-changed');
        }

        // ── Device / AP tracking ──────────────────────────────────────────────

        private _refreshWifiDevice(): void {
            const next = this._findBestWifiDevice();

            if (next !== this._wifiDevice) {
                this._disconnectDeviceSignals();
                this._disconnectApSignals();
                this._wifiDevice = next;
                this._activeAp   = null;
                this._prevTime   = 0; // reset traffic baseline on device change

                if (this._wifiDevice !== null)
                    this._connectDeviceSignals();
            }

            this._refreshActiveAp();
        }

        private _refreshActiveAp(): void {
            const next = this._wifiDevice?.get_active_access_point() ?? null;

            if (next !== this._activeAp) {
                this._disconnectApSignals();
                this._activeAp = next;

                if (this._activeAp !== null)
                    this._connectApSignals();
            }
        }

        /**
         * Prefer the WiFi device that has an active NM connection so we
         * follow traffic.  Fall back to the first WiFi adapter found so the
         * indicator still reports hardware state while disconnected.
         */
        private _findBestWifiDevice(): NM.DeviceWifi | null {
            if (this._client === null) return null;

            for (const conn of this._client.get_active_connections()) {
                for (const dev of conn.get_devices()) {
                    if (dev instanceof NM.DeviceWifi)
                        return dev;
                }
            }

            for (const dev of this._client.get_devices()) {
                if (dev instanceof NM.DeviceWifi)
                    return dev;
            }

            return null;
        }

        // ── Signal connect / disconnect ───────────────────────────────────────

        private _connectDeviceSignals(): void {
            if (this._wifiDevice === null) return;

            this._deviceSignals.push(
                this._wifiDevice.connect('notify::state',
                    () => this._onDeviceStateChanged()),
                this._wifiDevice.connect('notify::active-access-point',
                    () => this._onActiveApChanged()),
            );
        }

        private _disconnectDeviceSignals(): void {
            if (this._wifiDevice !== null) {
                // NM.Device has its own disconnect(cancellable) method that shadows
                // GObject's signal-handler disconnect at runtime. Use the static
                // GObject helper to bypass the overload ambiguity.
                for (const id of this._deviceSignals)
                    GObject.signal_handler_disconnect(this._wifiDevice, id);
            }
            this._deviceSignals = [];
        }

        private _connectApSignals(): void {
            if (this._activeAp === null) return;

            this._apSignals.push(
                // AP beacons update strength every ~10 s
                this._activeAp.connect('notify::strength',
                    () => this.emit('wifi-changed')),
            );
        }

        private _disconnectApSignals(): void {
            if (this._activeAp !== null) {
                for (const id of this._apSignals)
                    this._activeAp.disconnect(id);
            }
            this._apSignals = [];
        }

        // ── Public state snapshot ─────────────────────────────────────────────

        getState(): WifiState {
            if (this._client === null || this._wifiDevice === null)
                return {status: WifiStatus.UNAVAILABLE};

            const devState = this._wifiDevice.get_state();

            if (devState === NM.DeviceState.UNMANAGED ||
                devState === NM.DeviceState.UNAVAILABLE) {
                return {status: WifiStatus.UNAVAILABLE};
            }

            if (devState === NM.DeviceState.DISCONNECTED ||
                devState === NM.DeviceState.DEACTIVATING  ||
                devState === NM.DeviceState.FAILED) {
                return {status: WifiStatus.DISCONNECTED};
            }

            if (devState === NM.DeviceState.ACTIVATED && this._activeAp !== null) {
                const freq = this._activeAp.get_frequency();

                return {
                    status:    WifiStatus.CONNECTED,
                    ssid:      this._decodeSsid(this._activeAp),
                    strength:  this._activeAp.get_strength(),
                    bssid:     this._activeAp.get_bssid() ?? 'Unknown',
                    ip:        this._getIpv4Address() ?? 'Obtaining…',
                    band:      NetworkMonitor._frequencyToBand(freq),
                    frequency: freq,
                    rxRate:    this._rxRate,
                    txRate:    this._txRate,
                };
            }

            // All intermediate states: PREPARE, CONFIG, NEED_AUTH, IP_CONFIG…
            return {status: WifiStatus.CONNECTING};
        }

        // ── Private helpers ───────────────────────────────────────────────────

        private _decodeSsid(ap: NM.AccessPoint): string {
            const bytes = ap.get_ssid();
            const data  = bytes?.get_data();
            if (data === null || data === undefined || data.length === 0)
                return '(hidden SSID)';
            return NM.utils_ssid_to_utf8(data) ?? '(hidden SSID)';
        }

        private _getIpv4Address(): string | null {
            const ip4  = this._wifiDevice?.get_ip4_config();
            const addr = ip4?.get_addresses()?.[0];
            return addr?.get_address() ?? null;
        }

        private static _frequencyToBand(mhz: number): string {
            if (mhz >= 6000) return '6 GHz (Wi-Fi 6E)';
            if (mhz >= 5000) return '5 GHz';
            return '2.4 GHz';
        }
    }
);

export type NetworkMonitorInstance = InstanceType<typeof NetworkMonitor>;
