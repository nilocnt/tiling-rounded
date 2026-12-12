#!/usr/bin/env bash
# Syntax checks used by CI and available locally.
set -euo pipefail

cd "$(dirname "$0")/.."

find_source() {
    local suffix="$1"
    find . -type f -name "*.$suffix" \
        -not -path './.git/*' \
        -not -path './node_modules/*' \
        -not -path './dist/*' \
        -not -path './build/*' \
        -print0
}

echo "==> JavaScript syntax"
while IFS= read -r -d '' file; do
    # Recent Node versions detect ESM automatically. The stdin fallback keeps
    # this working on older releases, where --check assumes CommonJS.
    if ! node --check "$file" 2>/dev/null; then
        node --input-type=module --check < "$file"
    fi
done < <(find_source js)

echo "==> Shell syntax"
while IFS= read -r -d '' file; do
    bash -n "$file"
done < <(find scripts -type f -name '*.sh' -print0)

echo "==> JSON"
while IFS= read -r -d '' file; do
    python3 -m json.tool "$file" >/dev/null
done < <(find_source json)

echo "==> XML and UI"
while IFS= read -r -d '' file; do
    xmllint --noout "$file"
done < <(find . -type f \( -name '*.xml' -o -name '*.ui' \) \
    -not -path './.git/*' \
    -not -path './node_modules/*' \
    -not -path './dist/*' \
    -not -path './build/*' \
    -print0)

echo "==> GSettings schema"
glib-compile-schemas --strict --dry-run schemas

echo "All syntax checks passed."
