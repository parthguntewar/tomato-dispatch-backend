"""Static sandbox UI assets, served from an explicit route allowlist."""
from pathlib import Path

STATIC = Path(__file__).with_name("static")
ASSETS = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/ui": ("index.html", "text/html; charset=utf-8"),
    "/ui/app.css": ("app.css", "text/css; charset=utf-8"),
    "/ui/app.js": ("app.js", "application/javascript; charset=utf-8"),
}

def asset(path):
    filename, content_type = ASSETS[path]
    target = (STATIC / filename).resolve()
    root = STATIC.resolve()
    if root not in target.parents:
        raise ValueError("Invalid static asset path")
    return target.read_text(encoding="utf-8"), content_type
