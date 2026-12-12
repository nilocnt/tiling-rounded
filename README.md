# Tiling Rounded

An experimental GNOME Shell extension with tiling, rounded corners, and
window shadows.

The project keeps both features in one extension lifecycle, avoiding the
competing window-shader implementations that can cause square artifacts during
tiling and resizing.

## Features

- Layouts, shortcuts, popup tiling and resize handling.
- Six WinZones layout presets, with an import button in the Layouts
  preferences page and zone thumbnails drawn while dragging windows.
- Rounded corners and shadows for normal windows.
- Rounded-corner refreshes driven by the same window resize events used by
  GNOME Shell and the tiling engine.
- Separate enable/disable lifecycle for the combined extension.
- Existing tiling and rounded-corner settings are migrated to the unified
  GSettings schema.
- Corrected the upstream maximum-radius calculation that accessed `bounds[4]`
  even though the bounds array contains indexes `0` through `3`.

## Compatibility

- GNOME Shell 49, 50 and 51.
- Wayland and X11 are supported by the bundled rounded-corner effect.
- The extension uses the UUID `tiling-rounded@nilocnt`.

Runtime testing has confirmed GNOME Shell 49 on Fedora Silverblue 43,
GNOME Shell 50 on AnduinOS 2 and GNOME Shell 51 on Fedora 45.

## Installation

Create a complete EGO-compatible archive from the extension directory. GNOME's
pack command only includes the entry points by default, so the extension's
modules, assets and license/credit files must be added explicitly:

```bash
UUID="tiling-rounded@nilocnt"
gnome-extensions pack . \
  --extra-source=src \
  --extra-source=rounded \
  --extra-source=LICENSE \
  --extra-source=README.md
gnome-extensions install --force "$UUID.shell-extension.zip"
gnome-extensions enable "$UUID"
```

On Wayland, log out and back in if GNOME Shell does not reload the extension
immediately.

## Development

Validate the source tree and build the installable ZIP locally:

```bash
bash scripts/check.sh       # JavaScript, JSON, XML/UI and schema syntax
python3 tests/validate.py   # metadata, layouts, imports and asset checks
bash scripts/build.sh       # dist/tiling-rounded@nilocnt.shell-extension.zip
```

GitHub Actions runs the same checks on every push and pull request and uploads
the ZIP as a build artifact.

## Important: Disable Conflicting Extensions

Do not run other tiling or rounded-corner extensions at the same time as this
extension. Running overlapping effects can create duplicate handlers or visual
artifacts.

## Preferences

Tiling and Rounded Windows settings use the unified schema:

```text
org.gnome.shell.extensions.tiling-rounded
```

The extension exposes a Rounded Windows page with controls for the effect,
border, corner, shadow, and padding settings.

## Architecture

Tiling Rounded is responsible for window placement, layouts, tiling groups,
animations, rounded corners, and shadows. It listens to compositor actor size,
texture size, fullscreen, focus, and workspace changes.

While dragging a window, move to the top edge and release over a zone in the
layout thumbnail picker to snap the window there. The chosen layout becomes the
favorite for that monitor. Thumbnails are drawn from the layouts' rectangle
definitions, so no per-layout icon assets are needed.

On disable, all rounded effects, shadow actors, and signal connections are
removed before the tiling engine is torn down.

## Credits and licensing

Tiling Rounded is distributed as a whole under the GNU GPL, version 3 or (at
your option) any later version. See [LICENSE](LICENSE).

This extension incorporates and adapts code from:

- [Ubuntu Tiling Assistant](https://github.com/ubuntu/Tiling-Assistant), by
  Leleat and its contributors. Its upstream license is GPL-2.0-or-later.
- [Rounded Window Corners Reborn](https://github.com/flexagoon/rounded-window-corners),
  by flexagoon and contributors, based on the original project by yilozt. Its
  upstream license is GPL-3.0-or-later.
- WinZones layout presets and layout-thumbnail picker by Eugenio Schintu,
  licensed GPL-2.0-or-later. The zone trees are converted to Tiling Rounded's
  rectangle-layout format.
- GNOME Shell's `altTab.js` and `switcherPopup.js`, maintained by GNOME
  contributors and licensed GPL-2.0-or-later:
  [altTab.js](https://gitlab.gnome.org/GNOME/gnome-shell/-/blob/main/js/ui/altTab.js),
  [switcherPopup.js](https://gitlab.gnome.org/GNOME/gnome-shell/-/blob/main/js/ui/switcherPopup.js).

The upstream licenses are compatible with the license of this combined
extension. The linked projects retain their respective copyrights and
attributions.

## Status

This is an independent integration project and is not an official release of
either upstream project. Bug reports should include:

- GNOME Shell version;
- Wayland or X11 session;
- whether other tiling or rounded-corner extensions are disabled;
- the steps that reproduce the issue;
- relevant GNOME Shell logs.
