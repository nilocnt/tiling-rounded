/**
 * Every numpad key has two names: one for NumLock on (KP_9) and one for
 * NumLock off (KP_Prior). Mutter resolves both names to the same keycode, so
 * `<Super>KP_9` and `<Super>KP_Prior` are the same shortcut. When two
 * actions use them, only one of the two works, and which one can change
 * between sessions. GNOME binds the NumLock-off names itself, for example
 * `<Super>KP_Prior` to switch-to-workspace-left.
 */
const NUMPAD_NAMES = {
    KP_Insert: 'KP_0',
    KP_End: 'KP_1',
    KP_Down: 'KP_2',
    KP_Next: 'KP_3',
    KP_Page_Down: 'KP_3',
    KP_Left: 'KP_4',
    KP_Begin: 'KP_5',
    KP_Right: 'KP_6',
    KP_Home: 'KP_7',
    KP_Up: 'KP_8',
    KP_Prior: 'KP_9',
    KP_Page_Up: 'KP_9',
    KP_Delete: 'KP_Decimal'
};

const MODIFIER_NAMES = {
    primary: 'control',
    ctrl: 'control',
    mod1: 'alt',
    mod4: 'super'
};

/**
 * Brings an accelerator like '<Primary><Super>KP_Prior' into a form which
 * is the same for all names of the same shortcut.
 *
 * @param {string} accelerator a GTK accelerator string.
 * @returns {{modifiers: string, key: string}} the sorted modifiers and the
 *      key with its numpad name for NumLock on (if it is a numpad key).
 */
export function normalizeAccelerator(accelerator) {
    const modifiers = [...accelerator.matchAll(/<([^>]+)>/g)]
        .map(match => match[1].toLowerCase())
        .map(name => MODIFIER_NAMES[name] ?? name)
        .sort()
        .join('+');
    const key = accelerator.replace(/<[^>]+>/g, '');

    return { modifiers, key: NUMPAD_NAMES[key] ?? key };
}

/**
 * Removes the accelerators which are the same numpad shortcut as one of ours.
 * Accelerators for other keys are kept, even if they are the same as ours.
 *
 * @param {string[]} accelerators the accelerators of another action.
 * @param {string[]} ownAccelerators our accelerators.
 * @returns {{list: string[], removed: string[]}} the remaining and the
 *      removed accelerators.
 */
export function removeNumpadConflicts(accelerators, ownAccelerators) {
    const own = new Set();
    for (const accelerator of ownAccelerators) {
        const { modifiers, key } = normalizeAccelerator(accelerator);
        if (key.startsWith('KP_'))
            own.add(`${modifiers}|${key}`);
    }

    const list = [];
    const removed = [];
    for (const accelerator of accelerators) {
        const { modifiers, key } = normalizeAccelerator(accelerator);
        if (key.startsWith('KP_') && own.has(`${modifiers}|${key}`))
            removed.push(accelerator);
        else
            list.push(accelerator);
    }

    return { list, removed };
}
