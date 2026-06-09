/**
 * Minimal ambient type declarations for GNOME Shell JavaScript modules
 * (`resource:///org/gnome/shell/...` import specifiers).
 *
 * Rules that keep these declarations type-safe:
 *   • No `_init` declarations — that is a GJS internal; TypeScript consumers
 *     should only see `constructor` signatures.
 *   • `addMenuItem` accepts `AnyMenuItem` (a loose common interface) so that
 *     all three built-in item subclasses are assignable without fighting the
 *     TypeScript structural-subtype checker.
 *   • `add_child` is omitted here because it lives on `Clutter.Actor` — callers
 *     that need it should cast via `Clutter.Actor` (see indicator.ts).
 */

// ─── Extension base class ─────────────────────────────────────────────────────

declare module 'resource:///org/gnome/shell/extensions/extension.js' {
    import type Gio from 'gi://Gio';

    export class Extension {
        readonly uuid: string;
        readonly dir: Gio.File;
        readonly path: string;
        readonly metadata: Readonly<Record<string, unknown>>;

        enable(): void;
        disable(): void;
    }

    export function gettext(str: string): string;
    export function ngettext(str: string, strPlural: string, n: number): string;
}

// ─── Popup menu ───────────────────────────────────────────────────────────────

declare module 'resource:///org/gnome/shell/ui/popupMenu.js' {
    import type St from 'gi://St';

    export interface PopupBaseMenuItemParams {
        reactive?: boolean;
        can_focus?: boolean;
        activate?: boolean;
        focusOnHover?: boolean;
        style_class?: string;
    }

    /**
     * Loose structural type accepted by `PopupMenu.addMenuItem`.
     * All three concrete item classes satisfy this interface.
     */
    export interface AnyMenuItem {
        visible: boolean;
    }

    export class PopupMenu {
        addMenuItem(item: AnyMenuItem, position?: number): void;
        close(animate?: boolean): void;
        open(animate?: boolean): void;
    }

    export class PopupBaseMenuItem implements AnyMenuItem {
        visible: boolean;
        label: St.Label;
        sensitive: boolean;

        constructor(params?: PopupBaseMenuItemParams);

        connect(signal: 'activate', callback: (item: PopupBaseMenuItem) => void): number;
        connect(signal: string, callback: (...args: unknown[]) => void): number;
        disconnect(id: number): void;
    }

    export class PopupMenuItem extends PopupBaseMenuItem {
        // `label` is redeclared here only to guarantee its presence without
        // a narrower constructor signature that would conflict with the parent.
        label: St.Label;

        constructor(text: string, params?: PopupBaseMenuItemParams);
    }

    export class PopupSeparatorMenuItem extends PopupBaseMenuItem {
        constructor(text?: string);
    }
}

// ─── Panel menu ───────────────────────────────────────────────────────────────

declare module 'resource:///org/gnome/shell/ui/panelMenu.js' {
    import type Clutter from 'gi://Clutter';
    import type {PopupMenu} from 'resource:///org/gnome/shell/ui/popupMenu.js';

    export class Button extends Clutter.Actor {
        menu: PopupMenu;
        accessible_name: string;
        accessible_description: string;

        constructor(menuAlignment: number, nameText: string, dontCreateMenu?: boolean);

        destroy(): void;

        connect(signal: string, callback: (...args: unknown[]) => void): number;
        disconnect(id: number): void;
    }
}

// ─── Shell top-level ──────────────────────────────────────────────────────────

declare module 'resource:///org/gnome/shell/ui/main.js' {
    import type {Button} from 'resource:///org/gnome/shell/ui/panelMenu.js';

    export const panel: {
        addToStatusArea(
            role: string,
            indicator: Button,
            position?: number,
            box?: 'left' | 'center' | 'right'
        ): void;
    };
}
