/**
 * Ambient module declarations that bridge GJS `gi://` import specifiers to
 * the corresponding `@girs/*` npm type packages.
 */

// ─── GJS globals ─────────────────────────────────────────────────────────────
// GJS 1.70+ (GNOME 41+) ships a full WHATWG Console implementation.
// @girs/gjs does not currently declare it, so we declare it here.
declare const console: {
    log(...args: unknown[]): void;
    error(...args: unknown[]): void;
    warn(...args: unknown[]): void;
    info(...args: unknown[]): void;
    debug(...args: unknown[]): void;
    trace(...args: unknown[]): void;
};

/**
 *
 * TypeScript uses these declarations for type-checking only.  The `gi://`
 * specifiers are preserved verbatim in the compiled `.js` output — which is
 * exactly what GJS expects at runtime.
 *
 * If you upgrade to a different GNOME Shell version, only the St / Clutter
 * version suffix might need updating (e.g. St-14 → St-15 for GNOME 46).
 */

declare module 'gi://GObject' {
    export {default} from '@girs/gobject-2.0';
    export * from '@girs/gobject-2.0';
}

declare module 'gi://GObject?version=2.0' {
    export * from 'gi://GObject';
    export {default} from 'gi://GObject';
}

declare module 'gi://Gio' {
    export {default} from '@girs/gio-2.0';
    export * from '@girs/gio-2.0';
}

declare module 'gi://Gio?version=2.0' {
    export * from 'gi://Gio';
    export {default} from 'gi://Gio';
}

declare module 'gi://GLib' {
    export {default} from '@girs/glib-2.0';
    export * from '@girs/glib-2.0';
}

declare module 'gi://GLib?version=2.0' {
    export * from 'gi://GLib';
    export {default} from 'gi://GLib';
}

declare module 'gi://NM' {
    export {default} from '@girs/nm-1.0';
    export * from '@girs/nm-1.0';
}

declare module 'gi://NM?version=1.0' {
    export * from 'gi://NM';
    export {default} from 'gi://NM';
}

// St-15 and Clutter-15 are the versions shipped with GNOME Shell 45/46.
// Adjust the suffix if your shell version differs.
declare module 'gi://St' {
    export {default} from '@girs/st-15';
    export * from '@girs/st-15';
}

declare module 'gi://St?version=15' {
    export * from 'gi://St';
    export {default} from 'gi://St';
}

declare module 'gi://Clutter' {
    export {default} from '@girs/clutter-15';
    export * from '@girs/clutter-15';
}

declare module 'gi://Clutter?version=15' {
    export * from 'gi://Clutter';
    export {default} from 'gi://Clutter';
}

// ─── GTK 4 ───────────────────────────────────────────────────────────────────

declare module 'gi://Gtk' {
    export {default} from '@girs/gtk-4.0';
    export * from '@girs/gtk-4.0';
}

declare module 'gi://Gtk?version=4.0' {
    export * from 'gi://Gtk';
    export {default} from 'gi://Gtk';
}

// ─── Libadwaita ───────────────────────────────────────────────────────────────

declare module 'gi://Adw' {
    export {default} from '@girs/adw-1';
    export * from '@girs/adw-1';
}

declare module 'gi://Adw?version=1' {
    export * from 'gi://Adw';
    export {default} from 'gi://Adw';
}

// ─── GJS-specific globals ────────────────────────────────────────────────────
// ARGV is provided by GJS and holds the command-line arguments passed to the
// script.  @girs/gjs may not declare it, so we add it here.
declare const ARGV: string[];
