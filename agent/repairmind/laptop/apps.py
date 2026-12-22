"""Opening apps, folders, files and web pages. Apps come from this computer's own Start menu list, never from a
command the model wrote."""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import time
import webbrowser
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlsplit

from .projects import LaptopError, pick

# Files that are only ever shown by the app that opens them. Nothing that can run.
VIEWABLE = {".pdf", ".docx", ".xlsx", ".pptx", ".txt", ".md", ".csv", ".json", ".png", ".jpg", ".jpeg", ".gif", ".webp",
            ".mp4", ".mp3", ".wav", ".stl", ".obj", ".step", ".stp", ".dxf", ".ino"}
HIDDEN = re.compile(r"\b(uninstall|remove|readme|release notes|help)\b", re.I)


@dataclass(frozen=True)
class App:
    name: str
    id: str


_apps: tuple[float, list[App]] | None = None


def windows() -> bool:
    return sys.platform == "win32"


def installed() -> list[App]:
    """Everything in the Windows Start menu, Store apps included."""
    global _apps
    if not windows():
        raise LaptopError("Opening apps works on Windows only for now.")
    if _apps and time.monotonic() - _apps[0] < 300:
        return _apps[1]
    try:
        r = subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
                            "[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-StartApps | ConvertTo-Json -Compress"],
                           capture_output=True, timeout=30, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except (OSError, subprocess.TimeoutExpired):
        raise LaptopError("Couldn't read the list of apps from Windows.")
    found = parse(r.stdout.decode("utf-8", errors="replace"))
    if not found:
        raise LaptopError("Couldn't read the list of apps from Windows.")
    _apps = (time.monotonic(), found)
    return found


def parse(raw: str) -> list[App]:
    try:
        rows = json.loads(raw.lstrip("\ufeff") or "[]")
    except json.JSONDecodeError:
        return []
    rows = [rows] if isinstance(rows, dict) else rows
    out = {}
    for r in rows:
        name, app_id = str(r.get("Name") or "").strip(), str(r.get("AppID") or "").strip()
        # an AppID that is a web address is a Start menu link, not an app
        if name and app_id and "://" not in app_id and not HIDDEN.search(name):
            out.setdefault(name.lower(), App(name, app_id))
    return sorted(out.values(), key=lambda a: a.name.lower())


ALIASES = {"vscode": "Visual Studio Code", "vs code": "Visual Studio Code", "chrome": "Google Chrome", "edge": "Microsoft Edge",
           "explorer": "File Explorer", "files": "File Explorer", "calc": "Calculator", "arduino": "Arduino IDE"}


def find(name: str) -> App:
    found = installed()
    alias = ALIASES.get(name.strip().lower())
    if alias and any(a.name == alias for a in found):
        name = alias
    return pick(name, found, what="app")


def _start(args: list[str]) -> None:
    try:
        subprocess.Popen(args, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, close_fds=True)
    except OSError as e:
        raise LaptopError(f"Windows couldn't open it: {e.strerror or e}")


def open_app(app: App) -> None:
    _start(["explorer.exe", f"shell:AppsFolder\\{app.id}"])


def vscode() -> str | None:
    on_path = shutil.which("code")
    spots = [Path(on_path).resolve().parent.parent / "Code.exe"] if on_path else []
    for var, rel in (("LOCALAPPDATA", "Programs/Microsoft VS Code/Code.exe"), ("ProgramFiles", "Microsoft VS Code/Code.exe")):
        if os.getenv(var):
            spots.append(Path(os.environ[var]) / rel)
    return next((str(s) for s in spots if s.is_file()), None)


def open_in_vscode(folder: Path) -> None:
    exe = vscode()
    if not exe:
        raise LaptopError("Visual Studio Code isn't installed on this computer.")
    _start([exe, str(folder)])


def open_folder(folder: Path) -> None:
    if not windows():
        raise LaptopError("Opening folders works on Windows only for now.")
    _start(["explorer.exe", str(folder)])


def check_file(file: Path) -> None:
    if file.suffix.lower() not in VIEWABLE:
        raise LaptopError(f"RepairMind doesn't open {file.suffix or 'this kind of'} files, because they could run something.")


def open_file(file: Path) -> None:
    check_file(file)
    if not windows():
        raise LaptopError("Opening files works on Windows only for now.")
    try:
        os.startfile(str(file))  # type: ignore[attr-defined]
    except OSError as e:
        raise LaptopError(f"Windows couldn't open it: {e.strerror or e}")


def check_link(url: str) -> str:
    url = url.strip()
    try:
        u = urlsplit(url)
        good = u.scheme == "https" and bool(u.hostname) and not u.username and not re.search(r"[\s\"'<>\\^`|\x00-\x1f]", url)
    except ValueError:
        good = False
    if not good or len(url) > 1000:
        raise LaptopError("Only normal https web addresses can be opened.")
    return url


def open_link(url: str) -> None:
    if not webbrowser.open(check_link(url)):
        raise LaptopError("No browser could be opened.")
