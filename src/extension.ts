/**
 * extension.ts — GNOME Shell Extension entry point (GNOME 45+ ES module style)
 *
 * Responsibilities:
 *   enable()  — wire NetworkMonitor + AppSettings + WifiIndicator, insert into panel
 *   disable() — tear everything down cleanly
 */

import * as Main from "resource:///org/gnome/shell/ui/main.js";
import { Extension } from "resource:///org/gnome/shell/extensions/extension.js";

import { WifiIndicator, type WifiIndicatorInstance } from "./indicator.js";
import {
  NetworkMonitor,
  type NetworkMonitorInstance,
} from "./networkMonitor.js";
import { AppSettings, type AppSettingsInstance } from "./settings.js";

export default class WifiInfoExtension extends Extension {
  private _monitor: NetworkMonitorInstance | null = null;
  private _settings: AppSettingsInstance | null = null;
  private _indicator: WifiIndicatorInstance | null = null;

  override enable(): void {
    const iconsDir = `${this.path}/icons`;

    // 1. Settings — load from file and watch for changes made by the app
    this._settings = new AppSettings() as unknown as AppSettingsInstance;
    this._settings.load();
    this._settings.startWatching();

    // 2. Network monitor
    this._monitor = new NetworkMonitor();

    // 3. Indicator — subscribes to both monitor and settings in its constructor
    this._indicator = new WifiIndicator(
      this._monitor,
      this._settings,
      iconsDir,
    );

    // 4. Insert into right section of top bar
    Main.panel.addToStatusArea(this.uuid, this._indicator, 0, "right");

    // 5. Start NM.Client last so the first 'wifi-changed' fires into a fully
    //    constructed, panel-attached indicator
    this._monitor.start();
  }

  override disable(): void {
    this._indicator?.destroy();
    this._indicator = null;

    this._monitor?.destroy();
    this._monitor = null;

    this._settings?.stopWatching();
    this._settings = null;
  }
}
