#!/usr/bin/env bash
# Build an installable extension ZIP in dist/.
set -euo pipefail

cd "$(dirname "$0")/.."

UUID="tiling-rounded@nilocnt"
DIST="dist"
ZIP="$DIST/$UUID.shell-extension.zip"

command -v zip >/dev/null || {
    echo "zip is required to build the extension package" >&2
    exit 1
}

mkdir -p "$DIST"
rm -f "$ZIP"

# Keep the same file set as `gnome-extensions pack`: sources, assets, schema
# XML and the license/README. The compiled schema is intentionally excluded
# because GNOME compiles schemas when the extension is installed.
zip -qr "$ZIP" \
    metadata.json \
    extension.js \
    prefs.js \
    stylesheet.css \
    LICENSE \
    README.md \
    schemas \
    src \
    rounded \
    -x 'schemas/gschemas.compiled'

echo "Built $ZIP ($(du -h "$ZIP" | cut -f1))"
