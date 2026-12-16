#!/usr/bin/env python3
"""Makes the laptop page's colour icons from the app's own: every res/drawable/fe_*.xml that
tools/fluent_icons.py made (Microsoft's Fluent Emoji, Flat style, MIT licence) becomes the paths of
one entry in web/lib/fluent.js, which the page draws as inline SVG. One module rather than a file
per icon, so the page asks the server for them once.

    python3 -I tools/web_icons.py

Run it after tools/fluent_icons.py adds a drawing; web/test/page.test.mjs fails until then.
Anything in a drawable this script doesn't understand stops it rather than drawing something wrong.
"""
import json
import os
import re
import sys
from xml.etree import ElementTree

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
DRAWABLES = os.path.join(ROOT, "app", "src", "main", "res", "drawable")
OUT = os.path.join(ROOT, "web", "lib", "fluent.js")
A = "{http://schemas.android.com/apk/res/android}"
KNOWN = {f"{A}fillColor", f"{A}pathData", f"{A}fillAlpha", f"{A}fillType"}


def paths_of(path):
    root = ElementTree.parse(path).getroot()
    if root.tag != "vector" or root.get(f"{A}viewportWidth") != "32" or root.get(f"{A}viewportHeight") != "32":
        raise SystemExit(f"{path}: not a 32 x 32 vector")
    out = []
    for child in root:
        if child.tag != "path" or set(child.attrib) - KNOWN:
            raise SystemExit(f"{path}: a <{child.tag}> or attribute this script doesn't draw")
        colour = child.get(f"{A}fillColor", "")
        if not re.fullmatch(r"#[0-9A-Fa-f]{6}", colour):
            raise SystemExit(f"{path}: fill {colour!r}")
        alpha = float(child.get(f"{A}fillAlpha", "1"))
        even = child.get(f"{A}fillType", "nonZero") == "evenOdd"
        data = child.get(f"{A}pathData", "")
        if not re.fullmatch(r"[0-9MmLlHhVvCcSsQqTtAaZz.,\s-]+", data):
            raise SystemExit(f"{path}: path data with something else in it")
        out.append([colour.upper(), alpha, 1 if even else 0, data])
    return out


def main():
    names = sorted(n for n in os.listdir(DRAWABLES) if re.fullmatch(r"fe_[0-9a-f_]+\.xml", n))
    if not names:
        raise SystemExit(f"no fe_*.xml in {DRAWABLES}")
    lines = [
        "// Made by tools/web_icons.py from the app's res/drawable/fe_*.xml: Microsoft's Fluent Emoji (Flat),",
        "// MIT licence (docs/licenses/fluentui-emoji.txt). Don't edit by hand.",
        "//",
        "// Each emoji's code points, without variation selectors, joined by '_': its paths, each",
        "// [fill colour, fill opacity, 1 for the even-odd rule, path data] in a 32 x 32 box.",
        "",
        "export const FLUENT = {",
    ]
    for name in names:
        key = name[3:-4]
        lines.append(f"  '{key}': {json.dumps(paths_of(os.path.join(DRAWABLES, name)), separators=(',', ':'))},")
    lines[-1] = lines[-1].rstrip(",")
    lines.append("}")
    with open(OUT, "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")
    print(f"{len(names)} icons into {os.path.relpath(OUT, ROOT)}")


if __name__ == "__main__":
    sys.exit(main())
