/**
 * statusNotifier.ts — StatusNotifierItem + minimal dbusmenu
 *
 * Implements two D-Bus interfaces that make a tray icon appear in the GNOME
 * top bar via the ubuntu-appindicators extension (which ships with Ubuntu):
 *
 *   org.kde.StatusNotifierItem   ← the icon itself (icon name, tooltip, clicks)
 *   com.canonical.dbusmenu       ← right-click menu (Show/Hide  +  Quit)
 *
 * Flow:
 *   1. Export both interfaces on Gio.DBus.session (the app's existing connection).
 *   2. Call RegisterStatusNotifierItem on org.kde.StatusNotifierWatcher, passing
 *      our unique bus name (:1.NNN) so the watcher can find /StatusNotifierItem.
 *   3. The ubuntu-appindicators extension detects the new item and draws the icon.
 *
 * Note: GTK3 libayatana-appindicator3 cannot be used here because GTK3 and
 * GTK4 cannot coexist in the same process.  Raw D-Bus is the correct approach
 * for GTK4 tray icons.
 */

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {WifiStatus, formatRate, type INetworkMonitor, type WifiState} from './networkMonitor.js';

// ─── D-Bus XML definitions ────────────────────────────────────────────────────

const SNI_XML = `
<node>
  <interface name="org.kde.StatusNotifierItem">
    <property name="Category"       type="s"            access="read"/>
    <property name="Id"             type="s"            access="read"/>
    <property name="Title"          type="s"            access="read"/>
    <property name="Status"         type="s"            access="read"/>
    <property name="WindowId"       type="u"            access="read"/>
    <property name="IconName"       type="s"            access="read"/>
    <property name="IconThemePath"  type="s"            access="read"/>
    <property name="Menu"           type="o"            access="read"/>
    <property name="ItemIsMenu"     type="b"            access="read"/>
    <property name="ToolTip"        type="(sa(iiay)ss)" access="read"/>
    <method name="Activate">
      <arg type="i" direction="in" name="x"/>
      <arg type="i" direction="in" name="y"/>
    </method>
    <method name="SecondaryActivate">
      <arg type="i" direction="in" name="x"/>
      <arg type="i" direction="in" name="y"/>
    </method>
    <method name="ContextMenu">
      <arg type="i" direction="in" name="x"/>
      <arg type="i" direction="in" name="y"/>
    </method>
    <method name="Scroll">
      <arg type="i" direction="in" name="delta"/>
      <arg type="s" direction="in" name="orientation"/>
    </method>
    <signal name="NewTitle"/>
    <signal name="NewIcon"/>
    <signal name="NewToolTip"/>
    <signal name="NewStatus">
      <arg type="s" name="status"/>
    </signal>
  </interface>
</node>`;

const DBUSMENU_XML = `
<node>
  <interface name="com.canonical.dbusmenu">
    <property name="Version"       type="u"  access="read"/>
    <property name="TextDirection" type="s"  access="read"/>
    <property name="Status"        type="s"  access="read"/>
    <property name="IconThemePath" type="as" access="read"/>
    <method name="GetLayout">
      <arg type="i"          direction="in"  name="parentId"/>
      <arg type="i"          direction="in"  name="recursionDepth"/>
      <arg type="as"         direction="in"  name="propertyNames"/>
      <arg type="u"          direction="out" name="revision"/>
      <arg type="(ia{sv}av)" direction="out" name="layout"/>
    </method>
    <method name="GetGroupProperties">
      <arg type="ai"        direction="in"  name="ids"/>
      <arg type="as"        direction="in"  name="propertyNames"/>
      <arg type="a(ia{sv})" direction="out" name="properties"/>
    </method>
    <method name="GetProperty">
      <arg type="i" direction="in"  name="id"/>
      <arg type="s" direction="in"  name="name"/>
      <arg type="v" direction="out" name="value"/>
    </method>
    <method name="Event">
      <arg type="i" direction="in" name="id"/>
      <arg type="s" direction="in" name="eventId"/>
      <arg type="v" direction="in" name="data"/>
      <arg type="u" direction="in" name="timestamp"/>
    </method>
    <method name="EventGroup">
      <arg type="a(isvu)" direction="in"  name="events"/>
      <arg type="ai"      direction="out" name="idErrors"/>
    </method>
    <method name="AboutToShow">
      <arg type="i" direction="in"  name="id"/>
      <arg type="b" direction="out" name="needUpdate"/>
    </method>
    <method name="AboutToShowGroup">
      <arg type="ai" direction="in"  name="ids"/>
      <arg type="ai" direction="out" name="updatesNeeded"/>
      <arg type="ai" direction="out" name="idErrors"/>
    </method>
    <signal name="ItemsPropertiesUpdated">
      <arg type="a(ia{sv})" name="updatedProps"/>
      <arg type="a(ias)"    name="removedProps"/>
    </signal>
    <signal name="LayoutUpdated">
      <arg type="u" name="revision"/>
      <arg type="i" name="parent"/>
    </signal>
  </interface>
</node>`;

// ─── Icon names ───────────────────────────────────────────────────────────────

const ICON = Object.freeze({
    EXCELLENT: 'network-wireless-signal-excellent-symbolic',
    GOOD:      'network-wireless-signal-good-symbolic',
    OK:        'network-wireless-signal-ok-symbolic',
    WEAK:      'network-wireless-signal-weak-symbolic',
    NONE:      'network-wireless-signal-none-symbolic',
    OFFLINE:   'network-wireless-offline-symbolic',
    ACQUIRING: 'network-wireless-acquiring-symbolic',
    DISABLED:  'network-wireless-hardware-disabled-symbolic',
} as const);

function strengthToIconName(pct: number): string {
    if (pct >= 80) return ICON.EXCELLENT;
    if (pct >= 55) return ICON.GOOD;
    if (pct >= 30) return ICON.OK;
    if (pct >= 5)  return ICON.WEAK;
    return ICON.NONE;
}

// ─── Menu item IDs ────────────────────────────────────────────────────────────

const MENU = Object.freeze({ROOT: 0, TOGGLE: 1, SEP: 2, QUIT: 3});

// ─── StatusNotifier ───────────────────────────────────────────────────────────

export class StatusNotifier {

    private readonly _monitor:   INetworkMonitor;
    private readonly _onToggle:  () => void;
    private readonly _onQuit:    () => void;

    private _sniExported:   Gio.DBusExportedObject | null = null;
    private _menuExported:  Gio.DBusExportedObject | null = null;
    private _monitorSigId:  number | null = null;

    // SNI state reflected to D-Bus
    private _iconName:    string = ICON.OFFLINE;
    private _title:       string = 'Wi-Fi Info';
    private _tooltipBody: string = 'Loading…';

    constructor(
        monitor:  INetworkMonitor,
        onToggle: () => void,
        onQuit:   () => void,
    ) {
        this._monitor  = monitor;
        this._onToggle = onToggle;
        this._onQuit   = onQuit;
    }

    // ── Lifecycle ─────────────────────────────────────────────────────────────

    start(): void {
        const conn = Gio.DBus.session;

        // Export StatusNotifierItem on the app's existing session bus connection
        this._sniExported = Gio.DBusExportedObject.wrapJSObject(SNI_XML, this as unknown as object);
        this._sniExported["export"](conn, '/StatusNotifierItem');

        // Export dbusmenu for the right-click menu
        this._menuExported = Gio.DBusExportedObject.wrapJSObject(DBUSMENU_XML, this._makeMenuImpl());
        this._menuExported["export"](conn, '/MenuBar');

        // Register with ubuntu-appindicators' StatusNotifierWatcher using our
        // unique D-Bus name (:1.NNN) so the watcher can find /StatusNotifierItem.
        const uniqueName = conn.get_unique_name() ?? '';
        conn.call(
            'org.kde.StatusNotifierWatcher',
            '/StatusNotifierWatcher',
            'org.kde.StatusNotifierWatcher',
            'RegisterStatusNotifierItem',
            new GLib.Variant('(s)', [uniqueName]),
            null,
            Gio.DBusCallFlags.NONE,
            -1,
            null,
            (_source: Gio.DBusConnection | null, res: Gio.AsyncResult) => {
                try {
                    conn.call_finish(res);
                    console.log('[wifi-info] Registered with StatusNotifierWatcher');
                } catch (e) {
                    console.warn('[wifi-info] StatusNotifierWatcher unavailable (is ubuntu-appindicators enabled?):', (e as Error).message);
                }
            },
        );

        this._monitorSigId = this._monitor.connect('wifi-changed',
            () => this._syncState());
        this._syncState();
    }

    destroy(): void {
        if (this._monitorSigId !== null) {
            this._monitor.disconnect(this._monitorSigId);
            this._monitorSigId = null;
        }
        if (this._sniExported)  { this._sniExported.unexport();  this._sniExported  = null; }
        if (this._menuExported) { this._menuExported.unexport(); this._menuExported = null; }
    }

    // ── State sync ────────────────────────────────────────────────────────────

    private _syncState(): void {
        const state: WifiState = this._monitor.getState();

        switch (state.status) {
        case WifiStatus.CONNECTED:
            this._iconName    = strengthToIconName(state.strength);
            this._title       = state.ssid;
            this._tooltipBody =
                `Signal: ${state.strength}%  |  IP: ${state.ip}\n` +
                `↓ ${formatRate(state.rxRate)}  ↑ ${formatRate(state.txRate)}`;
            break;
        case WifiStatus.CONNECTING:
            this._iconName    = ICON.ACQUIRING;
            this._title       = 'Connecting…';
            this._tooltipBody = 'Associating with network';
            break;
        case WifiStatus.DISCONNECTED:
            this._iconName    = ICON.OFFLINE;
            this._title       = 'Wi-Fi Info';
            this._tooltipBody = 'Not connected';
            break;
        default:
            this._iconName    = ICON.DISABLED;
            this._title       = 'Wi-Fi Info';
            this._tooltipBody = 'Wi-Fi unavailable';
        }

        if (this._sniExported !== null) {
            this._sniExported.emit_signal('NewIcon',    new GLib.Variant('()', []));
            this._sniExported.emit_signal('NewToolTip', new GLib.Variant('()', []));
            this._sniExported.flush();
        }
    }

    // ── StatusNotifierItem D-Bus interface ────────────────────────────────────
    // These getters/methods are invoked by wrapJSObject on `this`.

    get Category()      { return 'ApplicationStatus'; }
    get Id()            { return 'wifi-info'; }
    get Title()         { return this._title; }
    get Status()        { return 'Active'; }
    get WindowId()      { return 0; }
    get IconName()      { return this._iconName; }
    get IconThemePath() { return ''; }
    get Menu()          { return '/MenuBar'; }
    get ItemIsMenu()    { return false; }
    get ToolTip(): GLib.Variant {
        return new GLib.Variant('(sa(iiay)ss)',
            ['', [] as Array<[number, number, Uint8Array]>, this._title, this._tooltipBody]);
    }

    Activate(_x: number, _y: number):          void { this._onToggle(); }
    SecondaryActivate(_x: number, _y: number): void { this._onToggle(); }
    ContextMenu(_x: number, _y: number):       void { this._onToggle(); }
    Scroll(_delta: number, _orientation: string): void {}

    // ── dbusmenu implementation ───────────────────────────────────────────────

    private _handleMenuEvent(id: number, eventId: string): void {
        if (eventId !== 'clicked') return;
        if (id === MENU.TOGGLE) this._onToggle();
        if (id === MENU.QUIT)   this._onQuit();
    }

    private _makeMenuImpl(): object {
        const self = this;
        const rev  = 1;

        return {
            get Version()       { return 3; },
            get TextDirection() { return 'ltr'; },
            get Status()        { return 'normal'; },
            get IconThemePath() { return [] as string[]; },

            GetLayout(
                _parentId: number,
                _recursionDepth: number,
                _propertyNames: string[],
            ): GLib.Variant {
                return new GLib.Variant('(u(ia{sv}av))', [
                    rev,
                    [
                        MENU.ROOT,
                        {'children-display': new GLib.Variant('s', 'submenu')},
                        [
                            new GLib.Variant('(ia{sv}av)', [
                                MENU.TOGGLE,
                                {
                                    'label':     new GLib.Variant('s', 'Show / Hide'),
                                    'enabled':   new GLib.Variant('b', true),
                                    'visible':   new GLib.Variant('b', true),
                                    'icon-name': new GLib.Variant('s', 'window-restore'),
                                },
                                [] as GLib.Variant[],
                            ]),
                            new GLib.Variant('(ia{sv}av)', [
                                MENU.SEP,
                                {'type': new GLib.Variant('s', 'separator')},
                                [] as GLib.Variant[],
                            ]),
                            new GLib.Variant('(ia{sv}av)', [
                                MENU.QUIT,
                                {
                                    'label':     new GLib.Variant('s', 'Quit'),
                                    'enabled':   new GLib.Variant('b', true),
                                    'visible':   new GLib.Variant('b', true),
                                    'icon-name': new GLib.Variant('s', 'application-exit'),
                                },
                                [] as GLib.Variant[],
                            ]),
                        ] as GLib.Variant[],
                    ],
                ]);
            },

            GetGroupProperties(
                ids: number[],
                _propertyNames: string[],
            ): GLib.Variant {
                const rows = ids.map((id): [number, Record<string, GLib.Variant>] => {
                    if (id === MENU.TOGGLE)
                        return [id, {'label': new GLib.Variant('s', 'Show / Hide')}];
                    if (id === MENU.SEP)
                        return [id, {'type': new GLib.Variant('s', 'separator')}];
                    if (id === MENU.QUIT)
                        return [id, {'label': new GLib.Variant('s', 'Quit')}];
                    return [id, {}];
                });
                return new GLib.Variant('a(ia{sv})', rows);
            },

            GetProperty(id: number, name: string): GLib.Variant {
                if (id === MENU.TOGGLE && name === 'label')
                    return new GLib.Variant('v', new GLib.Variant('s', 'Show / Hide'));
                if (id === MENU.QUIT && name === 'label')
                    return new GLib.Variant('v', new GLib.Variant('s', 'Quit'));
                return new GLib.Variant('v', new GLib.Variant('s', ''));
            },

            Event(
                id: number,
                eventId: string,
                _data: GLib.Variant,
                _timestamp: number,
            ): void {
                self._handleMenuEvent(id, eventId);
            },

            EventGroup(_events: GLib.Variant): GLib.Variant {
                return new GLib.Variant('(ai)', [[] as number[]]);
            },

            AboutToShow(_id: number): boolean { return false; },

            AboutToShowGroup(_ids: number[]): GLib.Variant {
                return new GLib.Variant('(aiai)', [
                    [] as number[],
                    [] as number[],
                ]);
            },
        };
    }
}
