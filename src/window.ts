/**
 * window.ts — GTK4 + Libadwaita application window
 *
 * Layout:
 *   Adw.ApplicationWindow
 *     Adw.ToolbarView
 *       ┬ Adw.HeaderBar
 *       └ Gtk.ScrolledWindow
 *           └ Gtk.Box (vertical)
 *               ├ status area  : custom icon + SSID title + status text
 *               ├ Gtk.Separator
 *               ├ Adw.PreferencesGroup  (Signal / IP / BSSID / Band / Download / Upload)
 *               ├ Adw.PreferencesGroup  "Panel Display" (4 × Adw.SwitchRow toggles)
 *               └ "Open Wi-Fi Settings" button
 */

import Adw from "gi://Adw";
import Gtk from "gi://Gtk?version=4.0";
import Gio from "gi://Gio";

import {
  WifiStatus,
  formatRate,
  type INetworkMonitor,
  type WifiState,
  type ConnectedState,
} from "./networkMonitor.js";
import { type AppSettingsInstance } from "./settings.js";

// ─── Icon helpers ─────────────────────────────────────────────────────────────

const ICON_OFFLINE = "wifi-offline";
const ICON_ACQUIRING = "wifi-acquiring";
const ICON_DISABLED = "wifi-disabled";

function strengthToIconKey(pct: number): string {
  if (pct >= 80) return "wifi-bars-excellent";
  if (pct >= 55) return "wifi-bars-good";
  if (pct >= 30) return "wifi-bars-ok";
  if (pct >= 5) return "wifi-bars-weak";
  return "wifi-bars-none";
}

function strengthToBar(pct: number): string {
  const filled = Math.round(pct / 20);
  return `${"█".repeat(filled)}${"░".repeat(5 - filled)}  ${pct}%`;
}

// ─── Icon loading helper ──────────────────────────────────────────────────────

function setImageFromIconsDir(
  image: Gtk.Image,
  iconsDir: string,
  iconKey: string,
): void {
  const file = Gio.File.new_for_path(`${iconsDir}/${iconKey}.svg`);
  image.set_from_gicon(new Gio.FileIcon({ file }));
}

// ─── InfoRow factory ──────────────────────────────────────────────────────────

interface InfoRow {
  readonly row: Adw.ActionRow;
  setValue(text: string): void;
}

function createInfoRow(title: string): InfoRow {
  const row = new Adw.ActionRow({ title, activatable: false });
  const valueLabel = new Gtk.Label({
    label: "—",
    valign: Gtk.Align.CENTER,
    css_classes: ["monospace"],
  });
  row.add_suffix(valueLabel);
  return {
    row,
    setValue(text: string): void {
      valueLabel.set_label(text);
    },
  };
}

// ─── Window factory ───────────────────────────────────────────────────────────

export function createWifiWindow(
  app: Adw.Application,
  monitor: INetworkMonitor,
  settings: AppSettingsInstance,
  iconsDir: string,
): Adw.ApplicationWindow {
  // ── Window ────────────────────────────────────────────────────────────────

  const win = new Adw.ApplicationWindow({
    application: app as unknown as Gtk.Application,
    title: "Wi-Fi Info",
    default_width: 360,
    default_height: 640,
  });

  // ── Header bar ────────────────────────────────────────────────────────────

  const headerBar = new Adw.HeaderBar();
  const toolbarView = new Adw.ToolbarView();
  toolbarView.add_top_bar(headerBar);

  const closeBtn = new Gtk.Button({
    icon_name: "application-exit-symbolic",
    tooltip_text: "Quit",
    css_classes: ["flat"],
  });
  closeBtn.connect("clicked", () => app.quit());
  headerBar.pack_end(closeBtn);

  // ── Status area (icon + SSID + state text) ────────────────────────────────

  const statusIcon = new Gtk.Image({
    pixel_size: 72,
  });
  setImageFromIconsDir(statusIcon, iconsDir, ICON_OFFLINE);

  const ssidLabel = new Gtk.Label({
    label: "Loading…",
    justify: Gtk.Justification.CENTER,
    wrap: true,
    css_classes: ["title-2"],
  });

  const statusText = new Gtk.Label({
    label: "",
    justify: Gtk.Justification.CENTER,
    css_classes: ["dim-label"],
  });

  const statusBox = new Gtk.Box({
    orientation: Gtk.Orientation.VERTICAL,
    spacing: 6,
    halign: Gtk.Align.CENTER,
    margin_top: 28,
    margin_bottom: 24,
    margin_start: 16,
    margin_end: 16,
  });
  statusBox.append(statusIcon);
  statusBox.append(ssidLabel);
  statusBox.append(statusText);

  // ── Details group ─────────────────────────────────────────────────────────

  const rowSignal = createInfoRow("Signal");
  const rowIp = createInfoRow("IP Address");
  const rowBssid = createInfoRow("BSSID");
  const rowBand = createInfoRow("Band");
  const rowDownload = createInfoRow("Download  ↓");
  const rowUpload = createInfoRow("Upload  ↑");

  const detailsGroup = new Adw.PreferencesGroup({
    title: "Network Details",
    margin_top: 4,
    margin_start: 12,
    margin_end: 12,
    margin_bottom: 8,
  });
  detailsGroup.add(rowSignal.row);
  detailsGroup.add(rowIp.row);
  detailsGroup.add(rowBssid.row);
  detailsGroup.add(rowBand.row);
  detailsGroup.add(rowDownload.row);
  detailsGroup.add(rowUpload.row);

  // ── Panel Display group ───────────────────────────────────────────────────

  const switchSsid = new Adw.SwitchRow({
    title: "SSID",
    subtitle: "Show network name in the top bar",
  });
  const switchSignal = new Adw.SwitchRow({
    title: "Signal",
    subtitle: "Show signal strength (%) in the top bar",
  });
  const switchDownload = new Adw.SwitchRow({
    title: "Download ↓",
    subtitle: "Show download speed in the top bar",
  });
  const switchUpload = new Adw.SwitchRow({
    title: "Upload ↑",
    subtitle: "Show upload speed in the top bar",
  });

  // Sync switch states from persisted settings (before wiring signals)
  switchSsid.set_active(settings.showSsid);
  switchSignal.set_active(settings.showSignal);
  switchDownload.set_active(settings.showDownload);
  switchUpload.set_active(settings.showUpload);

  // Wire switches → settings
  switchSsid.connect("notify::active", () => {
    settings.showSsid = switchSsid.get_active();
  });
  switchSignal.connect("notify::active", () => {
    settings.showSignal = switchSignal.get_active();
  });
  switchDownload.connect("notify::active", () => {
    settings.showDownload = switchDownload.get_active();
  });
  switchUpload.connect("notify::active", () => {
    settings.showUpload = switchUpload.get_active();
  });

  const panelGroup = new Adw.PreferencesGroup({
    title: "Panel Display",
    description:
      "Select which items appear next to the Wi-Fi icon in the system top bar",
    margin_top: 4,
    margin_start: 12,
    margin_end: 12,
    margin_bottom: 12,
  });
  panelGroup.add(switchSsid);
  panelGroup.add(switchSignal);
  panelGroup.add(switchDownload);
  panelGroup.add(switchUpload);

  // ── Settings button ───────────────────────────────────────────────────────

  const settingsBtn = new Gtk.Button({
    label: "Open Wi-Fi Settings",
    halign: Gtk.Align.START,
    margin_bottom: 20,
    css_classes: ["pill", "suggested-action"],
  });
  settingsBtn.connect("clicked", () => {
    try {
      Gio.Subprocess.new(
        ["gnome-control-center", "wifi"],
        Gio.SubprocessFlags.NONE,
      );
    } catch (e) {
      console.error(
        "[wifi-info] Could not open settings:",
        (e as Error).message,
      );
    }
  });

  // ── Assemble layout ───────────────────────────────────────────────────────

  const contentBox = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL });
  contentBox.append(statusBox);
  contentBox.append(
    new Gtk.Separator({ orientation: Gtk.Orientation.HORIZONTAL }),
  );
  contentBox.append(detailsGroup);
  contentBox.append(panelGroup);
  contentBox.append(settingsBtn);

  const scrolled = new Gtk.ScrolledWindow({
    hscrollbar_policy: Gtk.PolicyType.NEVER,
    vscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
  });
  scrolled.set_child(contentBox);

  toolbarView.set_content(scrolled);
  win.set_content(toolbarView);

  // ── State rendering ───────────────────────────────────────────────────────

  function setStatusText(
    label: string,
    cssClass: "dim-label" | "success" | "warning" | "error",
  ): void {
    statusText.set_label(label);
    for (const cls of ["dim-label", "success", "warning", "error"])
      statusText.remove_css_class(cls);
    statusText.add_css_class(cssClass);
  }

  function renderConnected(state: ConnectedState): void {
    setImageFromIconsDir(
      statusIcon,
      iconsDir,
      strengthToIconKey(state.strength),
    );
    ssidLabel.set_label(state.ssid);
    setStatusText("Connected", "success");

    rowSignal.setValue(strengthToBar(state.strength));
    rowIp.setValue(state.ip);
    rowBssid.setValue(state.bssid);
    rowBand.setValue(`${state.band}  (${state.frequency} MHz)`);
    rowDownload.setValue(formatRate(state.rxRate));
    rowUpload.setValue(formatRate(state.txRate));

    detailsGroup.set_visible(true);
    win.set_title(`Wi-Fi: ${state.ssid}`);
  }

  function renderConnecting(): void {
    setImageFromIconsDir(statusIcon, iconsDir, ICON_ACQUIRING);
    ssidLabel.set_label("Connecting…");
    setStatusText("Associating with network", "warning");

    rowSignal.setValue("—");
    rowIp.setValue("Waiting…");
    rowBssid.setValue("—");
    rowBand.setValue("—");
    rowDownload.setValue("—");
    rowUpload.setValue("—");

    detailsGroup.set_visible(true);
    win.set_title("Wi-Fi Info — Connecting");
  }

  function renderDisconnected(): void {
    setImageFromIconsDir(statusIcon, iconsDir, ICON_OFFLINE);
    ssidLabel.set_label("Not Connected");
    setStatusText("Wi-Fi is disconnected", "dim-label");
    detailsGroup.set_visible(false);
    win.set_title("Wi-Fi Info");
  }

  function renderUnavailable(): void {
    setImageFromIconsDir(statusIcon, iconsDir, ICON_DISABLED);
    ssidLabel.set_label("Wi-Fi Unavailable");
    setStatusText("No wireless hardware detected", "error");
    detailsGroup.set_visible(false);
    win.set_title("Wi-Fi Info");
  }

  function update(): void {
    const state: WifiState = monitor.getState();
    switch (state.status) {
      case WifiStatus.CONNECTED:
        renderConnected(state);
        break;
      case WifiStatus.CONNECTING:
        renderConnecting();
        break;
      case WifiStatus.DISCONNECTED:
        renderDisconnected();
        break;
      default:
        renderUnavailable();
    }
  }

  // ── Wire signals ──────────────────────────────────────────────────────────

  const sigId = monitor.connect("wifi-changed", update);

  win.connect("close-request", (): boolean => {
    win.hide();
    return true;
  });
  win.connect("destroy", () => {
    monitor.disconnect(sigId);
  });

  update();
  win.present();
  return win;
}
