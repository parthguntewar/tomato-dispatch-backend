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
    return (STATIC / filename).read_text(encoding="utf-8"), content_type
