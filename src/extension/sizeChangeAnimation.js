import { Clutter, GLib, Mtk, Shell, St } from '../dependencies/gi.js';
import { Main } from '../dependencies/shell.js';
import { WINDOW_ANIMATION_TIME } from './utility.js';

/**
 * How long to wait for a window to apply a requested geometry before
 * animating to whatever geometry it has by then. Also bounds how long the
 * real window actor stays hidden if start() is never called.
 */
const SETTLE_TIMEOUT_MS = 300;

/**
 * The running animations by window actor. At most one per actor.
 *
 * @type {Map<Meta.WindowActor, SizeChangeAnimation>}
 */
const runningAnimations = new Map();

/**
 * Animates a window from its old to its new geometry (tile, untile, move).
 *
 * This replaces the `Main.wm._prepareAnimationInfo()` hack. That private
 * function makes the Shell finish a size change which Mutter never started
 * when the window is resized with move_resize_frame(), which results in
 * 'Error in size change accounting.' in the journal. This class only uses
 * public API and never touches the Shell's size change bookkeeping.
 *
 * Usage, around the geometry change:
 *
 *     const anim = SizeChangeAnimation.prepare(window, oldRect);
 *     window.move_resize_frame(true, x, y, width, height);
 *     anim?.start({ x, y, width, height });
 *
 * Don't use it together with maximize()/unmaximize()/make_fullscreen():
 * Mutter and the Shell already animate those, it would animate twice.
 *
 * How it works (the same idea as the Shell's own size change animation):
 * prepare() puts a clone of the old window pixels on top and hides the real
 * actor. Once the window has the new size, the clone is scaled and faded out
 * towards the new geometry while the real actor is scaled from the old size
 * back to its normal size.
 */
export class SizeChangeAnimation {
    /**
     * Captures the window before its geometry changes.
     *
     * @param {Meta.Window} window the window which is about to change.
     * @param {{x: number, y: number, width: number, height: number}} [oldRect]
     *      the frame rect before the change. Defaults to the current one.
     * @returns {SizeChangeAnimation|null} `null` if there is nothing to
     *      animate (animations off, overview open, window not visible...).
     *      Calling start() on the result is mandatory otherwise.
     */
    static prepare(window, oldRect = window.get_frame_rect()) {
        if (!this._canAnimate(window))
            return null;

        const actor = window.get_compositor_private();
        const { x, y, width, height } = oldRect;
        if (width <= 0 || height <= 0)
            return null;

        // Same as before: stop in-flight transitions (this also finishes a
        // running animation of ours for this window).
        runningAnimations.get(actor)?.cancel();
        actor.remove_all_transitions();

        let content = null;
        try {
            content = Shell.util_get_content_for_window_actor(
                actor,
                new Mtk.Rectangle({ x, y, width, height })
            );
        } catch (e) {
            logError(e, 'Tiling Rounded: could not capture the window for the animation');
        }
        if (!content)
            return null;

        return new SizeChangeAnimation(window, actor, { x, y, width, height }, content);
    }

    static _canAnimate(window) {
        if (typeof Shell.util_get_content_for_window_actor !== 'function')
            return false;

        if (!St.Settings.get().enable_animations || Main.overview.visible)
            return false;

        const actor = window.get_compositor_private();
        return !!actor && actor.visible && window.showing_on_its_workspace();
    }

    constructor(window, actor, oldRect, content) {
        this._window = window;
        this._actor = actor;
        this._oldRect = oldRect;
        this._targetSize = null;
        this._done = false;
        this._actorDestroyed = false;
        this._origOpacity = actor.opacity;
        this._origPivot = actor.get_pivot_point();
        this._timeoutId = 0;
        this._idleId = 0;

        // Signals which live as long as the animation.
        this._tracker = {};
        // Signals which only wait for the window to get its new size.
        this._waitTracker = {};

        this._clone = new St.Widget({
            content,
            x: oldRect.x,
            y: oldRect.y,
            width: oldRect.width,
            height: oldRect.height
        });
        this._clone.set_offscreen_redirect(Clutter.OffscreenRedirect.ALWAYS);
        Main.uiGroup.add_child(this._clone);

        // Hide the real actor while the window changes. The clone shows the
        // old window instead. opacity, not hide(), so that Mutter's own
        // visibility handling of the actor isn't disturbed.
        actor.opacity = 0;

        runningAnimations.set(actor, this);

        actor.connectObject('destroy', () => {
            this._actorDestroyed = true;
            this._finish();
        }, this._tracker);
        window.connectObject('unmanaging', () => this._finish(), this._tracker);

        // Safety net in case start() is never called.
        this._armTimeout();
    }

    /**
     * Call right after the geometry change was requested. Waits until the
     * window has the requested size (on Wayland it is applied asynchronously)
     * and then runs the animation.
     *
     * @param {{width: number, height: number}} targetRect the requested geometry.
     */
    start(targetRect) {
        if (this._done)
            return;

        this._targetSize = { width: targetRect.width, height: targetRect.height };

        if (this._hasTargetSize()) {
            this._queueRun();
            return;
        }

        this._window.connectObject('size-changed', () => {
            if (this._hasTargetSize())
                this._queueRun();
        }, this._waitTracker);
        this._armTimeout();
    }

    /**
     * Stops the animation and restores the window.
     */
    cancel() {
        if (this._done)
            return;

        if (!this._actorDestroyed)
            this._actor.remove_all_transitions();
        this._finish();
    }

    _hasTargetSize() {
        const { width, height } = this._window.get_frame_rect();
        return width === this._targetSize.width && height === this._targetSize.height;
    }

    _armTimeout() {
        this._clearTimeout();
        this._timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, SETTLE_TIMEOUT_MS, () => {
            this._timeoutId = 0;
            this._run();
            return GLib.SOURCE_REMOVE;
        });
    }

    _clearTimeout() {
        if (this._timeoutId) {
            GLib.Source.remove(this._timeoutId);
            this._timeoutId = 0;
        }
    }

    /**
     * Run after the main loop got a turn, so the actor has the new geometry.
     */
    _queueRun() {
        if (this._idleId)
            return;

        this._clearTimeout();
        this._window.disconnectObject(this._waitTracker);
        this._idleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._idleId = 0;
            this._run();
            return GLib.SOURCE_REMOVE;
        });
    }

    _run() {
        if (this._done)
            return;

        this._clearTimeout();
        this._window.disconnectObject(this._waitTracker);

        const actor = this._actor;
        const source = this._oldRect;
        const target = this._window.get_frame_rect();
        if (target.width <= 0 || target.height <= 0) {
            this._finish();
            return;
        }

        const scaleX = target.width / source.width;
        const scaleY = target.height / source.height;
        // How the (new sized) real actor looks like at the start: as big as
        // the old window.
        const startScaleX = 1 / scaleX;
        const startScaleY = 1 / scaleY;

        // The actor is bigger than the frame rect (shadows etc.), so its
        // top left corner isn't at the frame's. Scaling happens around the
        // actor's top left corner, so correct for the frame's offset.
        const [actorX, actorY] = actor.get_position();
        const offsetX = target.x - actorX;
        const offsetY = target.y - actorY;

        actor.set_pivot_point(0, 0);
        actor.translation_x = source.x - target.x + offsetX * (1 - startScaleX);
        actor.translation_y = source.y - target.y + offsetY * (1 - startScaleY);
        actor.scale_x = startScaleX;
        actor.scale_y = startScaleY;
        actor.opacity = this._origOpacity;

        const mode = Clutter.AnimationMode.EASE_OUT_QUAD;

        this._clone.ease({
            x: target.x,
            y: target.y,
            scale_x: scaleX,
            scale_y: scaleY,
            opacity: 0,
            duration: WINDOW_ANIMATION_TIME,
            mode
        });

        // onStopped also runs when the transition is removed early.
        actor.ease({
            scale_x: 1,
            scale_y: 1,
            translation_x: 0,
            translation_y: 0,
            duration: WINDOW_ANIMATION_TIME,
            mode,
            onStopped: () => this._finish()
        });
    }

    _finish() {
        if (this._done)
            return;

        this._done = true;
        this._clearTimeout();
        if (this._idleId) {
            GLib.Source.remove(this._idleId);
            this._idleId = 0;
        }

        this._window.disconnectObject(this._waitTracker);
        this._window.disconnectObject(this._tracker);

        this._clone.destroy();
        this._clone = null;

        if (!this._actorDestroyed) {
            const actor = this._actor;
            actor.disconnectObject(this._tracker);
            actor.set_scale(1, 1);
            actor.set_translation(0, 0, 0);
            actor.set_pivot_point(...this._origPivot);
            actor.opacity = this._origOpacity;
        }

        if (runningAnimations.get(this._actor) === this)
            runningAnimations.delete(this._actor);
    }
}
