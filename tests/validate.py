#!/usr/bin/env python3
"""Structural checks for the Tiling Rounded extension.

Usage:
    python3 tests/validate.py
    python3 tests/validate.py dist/tiling-rounded@nilocnt.shell-extension.zip

The first form checks the repository. The second form also checks a built ZIP.
Only Python's standard library is required.
"""

from __future__ import annotations

import json
import re
import sys
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
UUID = "tiling-rounded@nilocnt"
SKIP_DIRS = {".git", ".github", "node_modules", "dist", "build", "__pycache__"}

errors: list[str] = []


def fail(message: str) -> None:
    errors.append(message)


def check(condition: bool, message: str) -> None:
    if not condition:
        fail(message)


def relative(path: Path) -> str:
    return str(path.relative_to(ROOT))


def iter_files(suffixes: set[str]):
    for path in ROOT.rglob("*"):
        if not path.is_file() or path.suffix not in suffixes:
            continue
        if any(part in SKIP_DIRS for part in path.relative_to(ROOT).parts):
            continue
        yield path


def load_json(path: Path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as exc:
        fail(f"{relative(path)}: invalid JSON: {exc}")
        return None


def is_number(value) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def check_metadata() -> dict | None:
    path = ROOT / "metadata.json"
    if not path.exists():
        fail("metadata.json is missing")
        return None

    metadata = load_json(path)
    if not isinstance(metadata, dict):
        fail("metadata.json must contain an object")
        return None

    for key in (
        "name", "description", "uuid", "url",
        "settings-schema", "gettext-domain", "shell-version", "version",
    ):
        check(key in metadata, f"metadata.json: missing required key '{key}'")

    check(metadata.get("uuid") == UUID,
          f"metadata.json: uuid must be {UUID!r}")
    check(isinstance(metadata.get("version"), int)
          and not isinstance(metadata.get("version"), bool)
          and metadata["version"] > 0,
          "metadata.json: version must be a positive integer")
    check(isinstance(metadata.get("version-name"), str)
          if "version-name" in metadata else True,
          "metadata.json: version-name must be a string")

    shell_versions = metadata.get("shell-version")
    check(isinstance(shell_versions, list) and bool(shell_versions),
          "metadata.json: shell-version must be a non-empty list")
    if isinstance(shell_versions, list):
        for version in shell_versions:
            check(isinstance(version, str) and version.isdigit(),
                  f"metadata.json: invalid shell-version {version!r}")

    return metadata


def check_layouts() -> int:
    path = ROOT / "src" / "layouts_example.json"
    if not path.exists():
        fail("src/layouts_example.json is missing")
        return 0

    layouts = load_json(path)
    if not isinstance(layouts, list):
        fail("src/layouts_example.json must contain a list")
        return 0

    names: set[str] = set()
    geometries: set[tuple] = set()

    for index, layout in enumerate(layouts):
        prefix = f"src/layouts_example.json[{index}]"
        if not isinstance(layout, dict):
            fail(f"{prefix}: layout must be an object")
            continue

        name = layout.get("_name")
        check(isinstance(name, str) and bool(name.strip()),
              f"{prefix}: layout must have a non-empty _name")
        if isinstance(name, str):
            check(name not in names, f"{prefix}: duplicate layout name {name!r}")
            names.add(name)

        items = layout.get("_items")
        check(isinstance(items, list) and bool(items),
              f"{prefix}: _items must be a non-empty list")
        if not isinstance(items, list):
            continue

        rectangles = []
        for item_index, item in enumerate(items):
            item_prefix = f"{prefix}._items[{item_index}]"
            if not isinstance(item, dict):
                fail(f"{item_prefix}: item must be an object")
                continue

            rect = item.get("rect")
            if not isinstance(rect, dict):
                fail(f"{item_prefix}: rect must be an object")
                continue

            values = {}
            for key in ("x", "y", "width", "height"):
                value = rect.get(key)
                check(is_number(value),
                      f"{item_prefix}: rect.{key} must be a number")
                if is_number(value):
                    values[key] = float(value)

            if len(values) != 4:
                continue

            x, y = values["x"], values["y"]
            width, height = values["width"], values["height"]
            check(0.0 <= x <= 1.0 and 0.0 <= y <= 1.0,
                  f"{item_prefix}: x/y must be within 0..1")
            check(width > 0.0 and height > 0.0,
                  f"{item_prefix}: width/height must be positive")
            check(x + width <= 1.0 + 1e-6,
                  f"{item_prefix}: rectangle exceeds the right edge")
            check(y + height <= 1.0 + 1e-6,
                  f"{item_prefix}: rectangle exceeds the bottom edge")

            rectangles.append(tuple(round(values[key], 6)
                                    for key in ("x", "y", "width", "height")))

        if rectangles:
            signature = tuple(sorted(rectangles))
            check(signature not in geometries,
                  f"{prefix}: duplicate layout geometry")
            geometries.add(signature)

    return len(layouts)


def check_xml() -> None:
    paths = list(iter_files({".xml", ".ui"}))
    check(bool(paths), "no XML or UI files found")
    for path in paths:
        try:
            ET.parse(path)
        except (OSError, ET.ParseError) as exc:
            fail(f"{relative(path)}: invalid XML: {exc}")


def check_schema(metadata: dict | None) -> None:
    paths = list((ROOT / "schemas").glob("*.gschema.xml"))
    check(bool(paths), "no GSettings schema found in schemas/")
    schema_ids = set()
    for path in paths:
        try:
            tree = ET.parse(path)
        except (OSError, ET.ParseError) as exc:
            fail(f"{relative(path)}: invalid XML: {exc}")
            continue
        for schema in tree.getroot().iter("schema"):
            schema_id = schema.get("id")
            if schema_id:
                schema_ids.add(schema_id)

    if metadata:
        settings_schema = metadata.get("settings-schema")
        check(settings_schema in schema_ids,
              f"metadata.json: settings-schema {settings_schema!r} "
              "does not match any schema in schemas/")


import_re = re.compile(
    r"""(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)\s*['"](\.{1,2}/[^'"]+)['"]"""
)


def check_imports() -> int:
    js_files = list(iter_files({".js"}))
    check(bool(js_files), "no JavaScript files found")

    for path in js_files:
        try:
            text = path.read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError) as exc:
            fail(f"{relative(path)}: cannot read file: {exc}")
            continue

        for specifier in import_re.findall(text):
            target = (path.parent / specifier).resolve()
            candidates = [target]
            if target.suffix == "":
                candidates.extend([target.with_suffix(".js"), target / "index.js"])
            if not any(candidate.exists() for candidate in candidates):
                fail(f"{relative(path)}: unresolved import {specifier!r}")

    return len(js_files)


def check_no_media_references() -> None:
    for path in iter_files({".js", ".css", ".ui", ".xml", ".json"}):
        try:
            text = path.read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError):
            continue
        check("media/" not in text,
              f"{relative(path)}: references the removed media/ directory")


def check_zip(path: Path) -> None:
    if not path.exists():
        fail(f"{path}: ZIP does not exist")
        return

    try:
        with zipfile.ZipFile(path) as archive:
            if archive.testzip() is not None:
                fail(f"{path}: ZIP is corrupt")
                return

            names = archive.namelist()
            for required in (
                "metadata.json",
                "extension.js",
                "prefs.js",
                "stylesheet.css",
                "LICENSE",
                "README.md",
                "src/layouts_example.json",
                "src/extension/layoutPicker.js",
                "schemas/org.gnome.shell.extensions.tiling-rounded.gschema.xml",
            ):
                check(required in names, f"{path}: missing {required}")

            forbidden_prefixes = (".git/", ".github/", "tests/", "dist/",
                                  "node_modules/", "media/")
            for name in names:
                check(not name.startswith(forbidden_prefixes),
                      f"{path}: contains forbidden entry {name!r}")

            metadata = json.loads(archive.read("metadata.json"))
            check(metadata.get("uuid") == UUID,
                  f"{path}: metadata.json has the wrong UUID")
    except (OSError, zipfile.BadZipFile, json.JSONDecodeError) as exc:
        fail(f"{path}: invalid ZIP: {exc}")


def main() -> int:
    zip_path = Path(sys.argv[1]) if len(sys.argv) > 1 else None

    metadata = check_metadata()
    layout_count = check_layouts()
    check_xml()
    check_schema(metadata)
    js_count = check_imports()
    check_no_media_references()
    if zip_path:
        check_zip(zip_path)

    if errors:
        print(f"{len(errors)} validation error(s):", file=sys.stderr)
        for error in errors:
            print(f"  - {error}", file=sys.stderr)
        return 1

    extra = f", ZIP {zip_path}" if zip_path else ""
    print(f"OK: metadata, {layout_count} layouts, {js_count} JavaScript files, "
          f"XML, schema and imports are valid{extra}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
