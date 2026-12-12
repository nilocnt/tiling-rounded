import { GLib } from '../dependencies/gi.js';
import { Settings } from '../common.js';

/**
 * Leaves a gap around maximized and fullscreen windows, revealing the
 * wallpaper.
 *
 * The window state isn't changed: the window actor is scaled down slightly
 * and moved inwards by the size of the gap. So the maximize/restore buttons
 * stay correct and the tiled windows' gaps (see the 'Gaps' preferences) are
 * not touched. The rounded corners module follows the actor's scale and
 * translation (including the shadow actor).
 *
 * The actor's scale is also used by the Shell's minimize and map animations
 * and by the size change animation of this extension, so the gap is
 * re-applied after such an animation and ignored while a scale transition
 * is running.
 */

const GAP_KEY = 'maximized-window-gap';
const MINIMIZE_ANIMATION_MS = 450;

export default class MaximizedWindowGap {
    constructor() {
        // Meta.Window -> signal ids
        this._windows = new Map();
        // [object, signal id] of the global signals
        this._signals = [];
        this._applySourceId = 0;
        this._destroyed = false;

        this._signals.push([
            global.display,
            global.display.connect('window-created', (_display, win) => {
                this._track(win);
                this._scheduleApply();
            })
        ]);

        // The actor may not exist when the window is created. The 'map'
        // signal makes sure that windows which start maximized get the gap.
        this._signals.push([
            global.window_manager,
            global.window_manager.connect('map', (_wm, actor) => {
                this._track(actor.meta_window);
                this._scheduleApply();
            })
        ]);

        this._settingsChangedId = Settings.changed(GAP_KEY, () => this._scheduleApply());

        for (const actor of global.get_window_actors())
            this._track(actor.meta_window);
    }

    destroy() {
        this._destroyed = true;
        this._cancelApply();

        if (this._settingsChangedId) {
            Settings.disconnect(this._settingsChangedId);
            this._settingsChangedId = 0;
        }

        for (const [object, id] of this._signals)
            object.disconnect(id);
        this._signals = [];

        for (const [win, ids] of this._windows) {
            for (const id of ids) {
                try {
                    win.disconnect(id);
                } catch {
                    // The window may be gone already.
                }
            }
            try {
                this._resetActor(win.get_compositor_private());
            } catch {
                // The window may be gone already.
            }
        }
        this._windows.clear();
    }

    _track(win) {
        if (this._destroyed || !win || this._windows.has(win))
            return;

        try {
            if (win.is_override_redirect())
                return;
        } catch {
            return;
        }

        const ids = [];
        const schedule = (delay = 0) => this._scheduleApply(delay);

        ids.push(win.connect('notify::maximized-horizontally', () => schedule()));
        ids.push(win.connect('notify::maximized-vertically', () => schedule()));
        ids.push(win.connect('notify::fullscreen', () => schedule()));
        ids.push(win.connect('size-changed', () => schedule()));
        // Minimizing/restoring animates the actor's scale, so wait for it.
        ids.push(win.connect('notify::minimized', () => schedule(MINIMIZE_ANIMATION_MS)));
        ids.push(win.connect('unmanaging', () => this._untrack(win)));

        this._windows.set(win, ids);
        this._apply(win);
    }

    _untrack(win) {
        const ids = this._windows.get(win);
        if (!ids)
            return;

        this._windows.delete(win);

        for (const id of ids) {
            try {
                win.disconnect(id);
            } catch {
                // The window may be gone already.
            }
        }
    }

    _scheduleApply(delay = 0) {
        if (this._destroyed)
            return;

        this._cancelApply();
        this._applySourceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
            this._applySourceId = 0;
            this._applyAll();
            return GLib.SOURCE_REMOVE;
        });
    }

    _cancelApply() {
        if (!this._applySourceId)
            return;

        GLib.Source.remove(this._applySourceId);
        this._applySourceId = 0;
    }

    _applyAll() {
        for (const win of [...this._windows.keys()])
            this._apply(win);
    }

    _apply(win) {
        if (this._destroyed)
            return;

        let actor = null;
        let minimized = false;
        let maximized = false;
        try {
            actor = win.get_compositor_private();
            minimized = win.minimized;
            // Both directions: half tiles are maximized in one direction only.
            maximized = (win.maximizedHorizontally && win.maximizedVertically) ||
                win.fullscreen;
        } catch {
            // The window was destroyed between scheduling and running.
            return;
        }
        if (!actor)
            return;

        // Minimized: 'notify::minimized' schedules the re-apply on restore.
        // Don't touch the actor while the animation is running.
        if (minimized)
            return;

        if (this._isScaleAnimating(actor)) {
            this._scheduleApply(MINIMIZE_ANIMATION_MS);
            return;
        }

        const gap = this._gap();

        if (!maximized || gap <= 0 || actor.width <= 0 || actor.height <= 0) {
            this._resetActor(actor);
            return;
        }

        const gapX = Math.min(gap, Math.floor(actor.width / 2));
        const gapY = Math.min(gap, Math.floor(actor.height / 2));
        const scaleX = Math.max(0.01, (actor.width - gapX * 2) / actor.width);
        const scaleY = Math.max(0.01, (actor.height - gapY * 2) / actor.height);

        try {
            // A pivot at the top left corner plus a translation moves the
            // actor inwards, leaving the same gap on all sides.
            actor.set_pivot_point(0, 0);
            actor.set_scale(scaleX, scaleY);
            actor.set_translation(gapX, gapY, 0);
        } catch (e) {
            console.debug(`Tiling Rounded: could not apply the maximized window gap: ${e}`);
        }
    }

    _resetActor(actor) {
        if (!actor)
            return;

        try {
            if (actor.scale_x !== 1 || actor.scale_y !== 1)
                actor.set_scale(1, 1);

            const [translationX, translationY] = actor.get_translation();
            if (translationX !== 0 || translationY !== 0)
                actor.set_translation(0, 0, 0);
        } catch {
            // The actor may be getting destroyed.
        }
    }

    _isScaleAnimating(actor) {
        try {
            return Boolean(actor.get_transition('scale-x') ||
                actor.get_transition('scale-y'));
        } catch {
            return false;
        }
    }

    _gap() {
        try {
            return Math.max(0, Settings.getInt(GAP_KEY));
        } catch {
            return 0;
        }
    }
}
