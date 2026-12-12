/**
 * @file Provides wrappers around the GSettings object that add type safety and
 * automatically convert values between JS types and GLib Variant types that
 * are used for storing GSettings.
 */
import GLib from 'gi://GLib';
/** Mapping of schema keys to their GLib Variant type string */
export const Schema = {
    'settings-version': 'u',
    blacklist: 'as',
    whitelist: 'b',
    'skip-libadwaita-app': 'b',
    'skip-libhandy-app': 'b',
    'border-width': 'i',
    'global-rounded-corner-settings': 'a{sv}',
    'custom-rounded-corner-settings': 'a{sv}',
    'focused-shadow': 'a{si}',
    'unfocused-shadow': 'a{si}',
    'keep-shadow-for-maximized-fullscreen': 'b',
    'debug-mode': 'b',
    'tweak-kitty-terminal': 'b',
};
/** The raw GSettings object for direct manipulation. */
export let prefs;
/**
 * Cache of unpacked preference values.
 *
 * Unpacking GVariants (`a{sv}` in particular) is expensive and the rounded
 * corners code reads the same keys many times per window refresh. Entries
 * are dropped when their key changes. Cached values are shared: callers
 * must treat them as read-only.
 */
const cache = new Map();
let cacheSignalId = 0;
/**
 * Initialize the {@link prefs} object with existing GSettings.
 *
 * @param gSettings - GSettings to initialize the prefs with.
 */
export function initPrefs(gSettings) {
    resetOutdated(gSettings);
    cache.clear();
    prefs = gSettings;
    // Connected before any other 'changed' handler, so handlers that read
    // preferences in response to a change never see a stale value.
    cacheSignalId = prefs.connect('changed', (_settings, key) => {
        cache.delete(key);
    });
}
/** Delete the {@link prefs} object for garbage collection. */
export function uninitPrefs() {
    if (prefs && cacheSignalId)
        prefs.disconnect(cacheSignalId);
    cacheSignalId = 0;
    cache.clear();
    prefs = null;
}
/**
 * Get a preference from GSettings and convert it from a GLib Variant to a
 * JavaScript type.
 *
 * @param key - The key of the preference to get.
 * @returns The value of the preference.
 */
export function getPref(key) {
    if (cache.has(key))
        return cache.get(key);
    const value = prefs.get_value(key).recursiveUnpack();
    cache.set(key, value);
    return value;
}
/**
 * Pack a value into a GLib Variant type and store it in GSettings.
 *
 * @param key - The key of the preference to set.
 * @param value - The value to set the preference to.
 */
export function setPref(key, value) {
    let variant;
    if (key === 'global-rounded-corner-settings') {
        variant = packRoundedCornerSettings(value);
    }
    else if (key === 'custom-rounded-corner-settings') {
        variant = packCustomRoundedCornerSettings(value);
    }
    else {
        // @ts-expect-error
        // TypeScript can't figure out that the value will always match the glib schema type here
        variant = new GLib.Variant(Schema[key], value);
    }
    prefs.set_value(key, variant);
}
/** A simple type-checked wrapper around {@link prefs.bind} */
export function bindPref(key, object, property, flags) {
    // @ts-expect-error: TODO https://github.com/gjsify/ts-for-gir/issues/431
    prefs.bind(key, object, property, flags);
}
/**
 * Reset setting keys that changed their type between releases
 * to avoid conflicts.
 *
 * @param settings the GSettings object to clean.
 */
// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: The function is inherently a huge if block.
function resetOutdated(settings) {
    const lastVersion = 9;
    const prefsCurrentVersion = settings
        .get_user_value('settings-version')
        ?.recursiveUnpack();
    const currentVersion = prefsCurrentVersion ?? 0;
    if (currentVersion < lastVersion) {
        if (currentVersion < 7) {
            if (settings.list_keys().includes('black-list')) {
                settings.reset('black-list');
            }
            settings.reset('global-rounded-corner-settings');
            settings.reset('custom-rounded-corner-settings');
            if (settings.list_keys().includes('border-color')) {
                settings.reset('border-color');
            }
            settings.reset('focused-shadow');
            settings.reset('unfocused-shadow');
        }
        if (currentVersion < 8) {
            const roundedCornerSettings = settings
                .get_value('global-rounded-corner-settings')
                .recursiveUnpack();
            if (roundedCornerSettings.borderRadius === 12) {
                roundedCornerSettings.borderRadius = 15;
                settings.set_value('global-rounded-corner-settings', packRoundedCornerSettings(roundedCornerSettings));
            }
        }
        if (currentVersion < 9) {
            // biome-ignore lint/style/useCollapsedIf: Match the format of other checks
            if (settings.list_keys().includes('enable-preferences-entry')) {
                settings.reset('enable-preferences-entry');
            }
        }
        settings.set_uint('settings-version', lastVersion);
    }
}
/**
 * Pack rounded corner settings into a GLib Variant object.
 *
 * Since rounded corner settings are stored as a dictionary where the values
 * are of different types, it can't be automatically packed into a variant.
 * Instead, we need to pack each of the values into the correct variant
 * type, and only then pack the entire dictionary into a variant with type
 * "a{sv}" (dictionary with string keys and arbitrary variant values).
 *
 * @param settings - The rounded corner settings to pack.
 * @returns The packed GLib Variant object.
 */
function packRoundedCornerSettings(settings) {
    const padding = new GLib.Variant('a{su}', settings.padding);
    const keepRoundedCorners = new GLib.Variant('a{sb}', settings.keepRoundedCorners);
    const borderRadius = GLib.Variant.new_uint32(settings.borderRadius);
    const smoothing = GLib.Variant.new_double(settings.smoothing);
    const borderColor = new GLib.Variant('(dddd)', settings.borderColor);
    const enabled = GLib.Variant.new_boolean(settings.enabled);
    const variantObject = {
        padding,
        keepRoundedCorners,
        borderRadius,
        smoothing,
        borderColor,
        enabled,
    };
    return new GLib.Variant('a{sv}', variantObject);
}
/**
 * Pack custom rounded corner overrides into a GLib Variant object.
 *
 * Custom rounded corner settings are stored as a dictionary from window
 * wm_class to {@link RoundedCornerSettings} objects. See the documentation for
 * {@link packRoundedCornerSettings} for more information on why manual packing
 * is needed here.
 *
 * @param settings - The custom rounded corner setting overrides to pack.
 * @returns The packed GLib Variant object.
 */
function packCustomRoundedCornerSettings(settings) {
    const packedSettings = {};
    for (const [wmClass, windowSettings] of Object.entries(settings)) {
        packedSettings[wmClass] = packRoundedCornerSettings(windowSettings);
    }
    const variant = new GLib.Variant('a{sv}', packedSettings);
    return variant;
}
