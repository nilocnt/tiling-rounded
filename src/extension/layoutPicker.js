// SPDX-License-Identifier: GPL-3.0-or-later
// The drag-time layout picker is inspired by WinZones by Eugenio Schintu
// (GPL-2.0-or-later). Its layouts are drawn as zone thumbnails instead of
// using icon assets.

import { Clutter, GObject, St } from '../dependencies/gi.js';
import { Main } from '../dependencies/shell.js';

import { Settings } from '../common.js';
import { Util } from './utility.js';

const LayoutPickerVisibility = {
    HIDDEN: 0,
    PEAK: 1,
    SHOWN: 2
};

const THUMB_WIDTH = 96;
const THUMB_PADDING = 6;
const THUMB_SPACING = 8;
const BAR_PADDING = 10;
const ZONE_GAP = 2;
const MAX_WIDTH_RATIO = 0.9;
const PEEK_HEIGHT = 12;

/**
 * Shows the thumbnails of the user's layouts while a window is dragged.
 *
 * The picker is driven by the pointer, so it never needs to be reactive: the
 * move handler asks it which zone is under the pointer.
 */
export const LayoutPicker = GObject.registerClass(
class LayoutPicker extends St.Bin {
    _init() {
        super._init({
            style_class: 'tiling-menu-container'
        });

        this._container = new St.BoxLayout({
            x_expand: true,
            orientation: Clutter.Orientation.HORIZONTAL
        });

        this.set_child(this._container);

        this._addChrome();

        this._visibility = LayoutPickerVisibility.HIDDEN;
        this._dragging = false;
        this._buildMonitor = -1;
        this._bar = null;
        this._hits = [];
        this._activeHit = null;
        this._selection = null;

        // e.g a dock is enabled and or disabled
        global.display.connectObject('workareas-changed', () => {
            this._updateAllocation(global.display.get_current_monitor());
        }, this);

        Main.layoutManager.connectObject('monitors-changed', () => {
            this._updateAllocation(global.display.get_current_monitor());
        }, this);

        // GNOME Shell doesn't disable extensions when shutting down, so stop
        // reacting to monitor and work-area changes as soon as it shuts down.
        global.connectObject('shutdown', () => {
            global.display.disconnectObject(this);
            Main.layoutManager.disconnectObject(this);
        }, this);

        // The picker only needs to know when the move it reacts to is over,
        // so it can hide itself without the move handler having to track it.
        global.display.connectObject('grab-op-end', () => this.onMoveFinished(), this);

        // just in case extension is enabled and disable
        this._updateAllocation(global.display.get_current_monitor());

        this.connectObject('notify::translation-y', () => {
            this.set_clip(
                0,
                this.height - this.translation_y,
                this.width,
                this.height
            );
        }, this);
    }

    _setVisibility(visibility) {
        if (this._visibility === visibility)
            return;

        this._visibility = visibility;

        this.opacity = 255;
        this.reactive = true;

        const positions = [
            0,
            this.get_theme_node().get_padding(St.Side.BOTTOM) + PEEK_HEIGHT,
            this.height
        ];

        this.remove_all_transitions();

        this.ease({
            translation_y: positions[visibility],
            duration: 250,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            onComplete: () => {
                this.opacity = this._visibility !== LayoutPickerVisibility.HIDDEN ? 255 : 0;
                this.reactive = this._visibility !== LayoutPickerVisibility.HIDDEN;

                // Once the picker is fully shown onMoving might not be able to
                // update the selection, for situations like no cursor update
                // after the picker is fully shown.
                if (this._visibility === LayoutPickerVisibility.SHOWN) {
                    const [curX, curY] = global.get_pointer();
                    this._updateSelection(curX, curY);
                }
            }
        });
    }

    /**
     * @param {number} curX the pointer's x coordinate.
     * @param {number} curY the pointer's y coordinate.
     * @param {number} monitorIndex the monitor the window is on.
     * @returns {object|null} the zone under the pointer or null.
     */
    onMoving(curX, curY, monitorIndex = global.display.get_current_monitor()) {
        if (this._dragging === false)
            return null;

        if (this._buildMonitor !== monitorIndex)
            this._rebuild(monitorIndex);

        this._updateAllocation(monitorIndex);

        if (!this._bar)
            return null;

        const [w, h] = this.get_size();
        const [mx] = this.get_transformed_position();

        const themeNode = this.get_theme_node();
        const paddingLeft = themeNode.get_padding(St.Side.LEFT);
        const paddingRight = themeNode.get_padding(St.Side.RIGHT);
        const paddingBottom = themeNode.get_padding(St.Side.BOTTOM);

        const monitorArea = Main.layoutManager.monitors[monitorIndex];
        const area = this._getArea(monitorIndex);

        if (!monitorArea || !area)
            return null;

        // Use monitorArea.y as the lower bound instead of area.y so the picker
        // also reveals while the cursor is over a chrome such as the top bar.
        if (
            curY >= monitorArea.y &&
            curY <= area.y + h - paddingBottom &&
            curX >= mx + paddingLeft &&
            curX <= mx + w - paddingRight
        )
            this._setVisibility(LayoutPickerVisibility.SHOWN);
        else
            this._setVisibility(LayoutPickerVisibility.PEAK);

        if (this._visibility === LayoutPickerVisibility.SHOWN)
            return this._updateSelection(curX, curY);

        this._setSelection(null);
        return null;
    }

    onMoveStarted() {
        this._dragging = true;
        this._rebuild(global.display.get_current_monitor());
        this._setVisibility(LayoutPickerVisibility.PEAK);
    }

    onMoveFinished() {
        this._dragging = false;
        this._setSelection(null);
        this._setVisibility(LayoutPickerVisibility.HIDDEN);
    }

    /**
     * @param {number} x the pointer's x coordinate.
     * @param {number} y the pointer's y coordinate.
     * @returns {boolean} whether the pointer is over the shown picker.
     */
    contains(x, y) {
        if (this._visibility !== LayoutPickerVisibility.SHOWN || !this._bar)
            return false;

        const [barX, barY] = this._bar.get_transformed_position();
        const [barWidth, barHeight] = this._bar.get_size();

        return x >= barX && x < barX + barWidth &&
            y >= barY && y < barY + barHeight;
    }

    _updateSelection(x, y) {
        if (!this._bar)
            return null;

        const [barX, barY] = this._bar.get_transformed_position();
        const hit = this._hits.find(({ hitRect }) =>
            x >= barX + hitRect.x && x < barX + hitRect.x + hitRect.width &&
            y >= barY + hitRect.y && y < barY + hitRect.y + hitRect.height) ?? null;

        if (hit !== this._activeHit) {
            this._activeHit?.actor.remove_style_pseudo_class('active');
            hit?.actor.add_style_pseudo_class('active');
            this._activeHit = hit;
        }

        this._selection = hit;
        return hit;
    }

    _setSelection(selection) {
        if (selection === this._activeHit)
            return;

        this._activeHit?.actor.remove_style_pseudo_class('active');
        selection?.actor.add_style_pseudo_class('active');
        this._activeHit = selection;
        this._selection = selection;
    }

    _getVisibleLayouts() {
        return Util.getLayouts()
            .map((layout, layoutIndex) => ({ layout, layoutIndex }))
            .filter(({ layout }) => Array.isArray(layout?._items) &&
                layout._items.some(item => this._isValidRect(item?.rect)));
    }

    _rebuild(monitorIndex) {
        const monitor = Main.layoutManager.monitors[monitorIndex];

        this._buildMonitor = monitorIndex;
        this._container.destroy_all_children();
        this._bar = null;
        this._hits = [];
        this._activeHit = null;
        this._selection = null;

        if (!monitor)
            return;

        const layouts = this._getVisibleLayouts();
        if (!layouts.length)
            return;

        const thumbHeight = Math.max(1, Math.round(
            THUMB_WIDTH * monitor.height / monitor.width));
        const cellWidth = THUMB_WIDTH + 2 * THUMB_PADDING;
        const cellHeight = thumbHeight + 2 * THUMB_PADDING;
        const maxWidth = Math.floor(monitor.width * MAX_WIDTH_RATIO);
        const columnsThatFit = Math.max(1, Math.floor(
            (maxWidth - 2 * BAR_PADDING + THUMB_SPACING) /
            (cellWidth + THUMB_SPACING)
        ));
        const columns = Math.min(layouts.length, columnsThatFit);
        const rows = Math.ceil(layouts.length / columns);
        const width = 2 * BAR_PADDING + columns * cellWidth +
            (columns - 1) * THUMB_SPACING;
        const height = 2 * BAR_PADDING + rows * cellHeight +
            (rows - 1) * THUMB_SPACING;

        const favorites = Settings.getStrv('favorite-layouts');
        const favoriteIndex = Number.parseInt(favorites[monitorIndex] ?? '-1', 10);

        const bar = new St.Widget({
            style_class: 'tiling-rounded-layout-bar',
            width,
            height
        });
        this._bar = bar;

        layouts.forEach(({ layout, layoutIndex }, displayIndex) => {
            const cellX = BAR_PADDING +
                displayIndex % columns * (cellWidth + THUMB_SPACING);
            const cellY = BAR_PADDING +
                Math.floor(displayIndex / columns) * (cellHeight + THUMB_SPACING);
            const cell = new St.Widget({
                style_class: 'tiling-rounded-layout-thumb',
                x: cellX,
                y: cellY,
                width: cellWidth,
                height: cellHeight
            });

            if (layoutIndex === favoriteIndex)
                cell.add_style_pseudo_class('checked');

            for (const [zoneIndex, item] of layout._items.entries()) {
                const rect = item?.rect;
                if (!this._isValidRect(rect))
                    continue;

                const zoneX = THUMB_PADDING + rect.x * THUMB_WIDTH + ZONE_GAP / 2;
                const zoneY = THUMB_PADDING + rect.y * thumbHeight + ZONE_GAP / 2;
                const zoneWidth = Math.max(2, rect.width * THUMB_WIDTH - ZONE_GAP);
                const zoneHeight = Math.max(2, rect.height * thumbHeight - ZONE_GAP);
                const zone = new St.Widget({
                    style_class: 'tiling-rounded-layout-zone',
                    x: zoneX,
                    y: zoneY,
                    width: zoneWidth,
                    height: zoneHeight
                });
                cell.add_child(zone);
                this._hits.push({
                    layout,
                    layoutIndex,
                    zoneIndex,
                    item,
                    // Normalized rectangle used for tiling the window.
                    layoutRect: rect,
                    actor: zone,
                    // Rectangle in thumbnail pixels, relative to the bar, used
                    // only for hit testing.
                    hitRect: {
                        x: cellX + zoneX,
                        y: cellY + zoneY,
                        width: zoneWidth,
                        height: zoneHeight
                    }
                });
            }

            bar.add_child(cell);
        });

        this._container.add_child(bar);
        this.queue_relayout();
    }

    _isValidRect(rect) {
        return rect && Number.isFinite(rect.x) && Number.isFinite(rect.y) &&
            Number.isFinite(rect.width) && Number.isFinite(rect.height) &&
            rect.x >= 0 && rect.y >= 0 &&
            rect.width > 0 && rect.height > 0 &&
            rect.x + rect.width <= 1 && rect.y + rect.height <= 1;
    }

    _getArea(monitorIndex) {
        const monitorArea = Main.layoutManager.monitors[monitorIndex];

        if (!monitorArea)
            return null;

        if (monitorArea.inFullscreen)
            return monitorArea;

        const activeWs = global.workspace_manager.get_active_workspace();
        return activeWs.get_work_area_for_monitor(monitorIndex);
    }

    _updateAllocation(monitorIndex) {
        // The current monitor can already be gone (e.g. when the last monitor
        // is removed during shutdown), so make sure it still exists before
        // asking Mutter for its work area.
        if (!Main.layoutManager.monitors[monitorIndex])
            return;

        const area = this._getArea(monitorIndex);

        if (area === null)
            return;

        const [, natWidth] = this.get_preferred_width(-1);
        const [, natHeight] = this.get_preferred_height(-1);

        const targetX = Math.round(area.x + (area.width - natWidth) / 2);
        const targetY = Math.round(area.y - natHeight);

        if (targetX === this.x && targetY === this.y)
            return;

        this.set_position(targetX, targetY);

        this.remove_all_transitions();

        this._visibility = LayoutPickerVisibility.HIDDEN;
        this.translation_y = 0;
        this.opacity = 0;
        this.reactive = false;
    }

    _addChrome() {
        Main.layoutManager.addChrome(this, {
            affectsStruts: false,
            trackFullscreen: false
        });
    }

    _untrackChrome() {
        Main.layoutManager.untrackChrome(this);
    }

    destroy() {
        this._untrackChrome();

        global.display.disconnectObject(this);
        Main.layoutManager.disconnectObject(this);

        super.destroy();
    }
});
