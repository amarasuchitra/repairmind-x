"""The Git projects on this computer: where they are, what may be read, and what Git is allowed to run.

Only folders that are Git projects can be reached, and only files Git tracks can be read. Files that usually hold
passwords or keys are never read, shown in a diff or committed. Git always runs with a fixed list of arguments,
never through a shell.
"""

from __future__ import annotations

import os
import re
import subprocess
import time
from dataclasses import dataclass
from pathlib import Path

READ_TIMEOUT = 20.0
NET_TIMEOUT = 180.0  # long enough to sign in to GitHub if Git asks
SCAN_DEPTH = 3
SCAN_SECONDS = 60.0
MAX_TEXT = 5000

SKIP = {"node_modules", "appdata", "venv", ".venv", "env", "site-packages", "__pycache__", "anaconda3", "dist", "build"}
SECRET = re.compile(
    r"(^|/)(\.env(\.(?!example$|sample$|template$)[^/]*)?|\.netrc|\.npmrc|\.pypirc|\.git-credentials|id_(rsa|dsa|ecdsa|ed25519)[^/]*"
    r"|[^/]*\.(pem|key|pfx|p12|ppk|jks|keystore|kdbx)|(credentials|secrets?|service[-_]?account[^/]*)\.(json|ya?ml|toml|txt|ini))$", re.I)


class LaptopError(Exception):
    """Something the person should hear, in plain words."""


@dataclass(frozen=True)
class Project:
    name: str
    path: Path


def is_secret(rel: str) -> bool:
    return bool(SECRET.search(rel.replace("\\", "/")))


def roots() -> list[Path]:
    """Folders to look for projects in: RMX_LAPTOP_FOLDERS, or the usual places."""
    custom = os.getenv("RMX_LAPTOP_FOLDERS", "").strip()
    if custom:
        found = [Path(p.strip()).expanduser() for p in custom.split(os.pathsep) if p.strip()]
    else:
        home = Path.home()
        found = [home / p for p in ("Downloads", "Documents", "Desktop", "source", "OneDrive/Documents", "OneDrive/Desktop")]
    return [p.resolve() for p in found if p.is_dir()]


_cache: tuple[float, tuple, list[Project]] | None = None


def _walk(folder: Path, depth: int, out: dict[Path, Project]) -> None:
    try:
        if (folder / ".git").exists():
            out[folder] = Project(folder.name, folder)
            return
        if depth <= 0:
            return
        children = [c for c in folder.iterdir()
                    if not c.name.startswith(".") and c.name.lower() not in SKIP and c.is_dir() and not c.is_symlink()]
    except OSError:
        return
    for c in children:
        _walk(c, depth - 1, out)


def projects(fresh: bool = False) -> list[Project]:
    global _cache
    where = roots()
    key = tuple(where)
    if not fresh and _cache and _cache[1] == key and time.monotonic() - _cache[0] < SCAN_SECONDS:
        return _cache[2]
    out: dict[Path, Project] = {}
    for r in where:
        _walk(r, SCAN_DEPTH, out)
    if not os.getenv("RMX_LAPTOP_FOLDERS", "").strip():
        # projects kept straight in the home folder; the home folder itself is never a project
        try:
            for c in Path.home().iterdir():
                if not c.name.startswith(".") and c.name.lower() not in SKIP and c.is_dir() and (c / ".git").exists():
                    out[c.resolve()] = Project(c.name, c.resolve())
        except OSError:
            pass
    found = sorted(out.values(), key=lambda p: p.name.lower())
    _cache = (time.monotonic(), key, found)
    return found


def _norm(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", s.lower())


def pick(name: str, options: list, label=lambda x: x.name, what: str = "project"):
    """The one option the person named, or a LaptopError that lists the likely ones. Never a guess between two."""
    q = _norm(name)
    if not q:
        raise LaptopError(f"Which {what}? " + _some([label(o) for o in options]))
    for test in (lambda n: n == q, lambda n: n.startswith(q), lambda n: q in n):
        hits = [o for o in options if test(_norm(label(o)))]
        if len(hits) == 1:
            return hits[0]
        if hits:
            raise LaptopError(f"More than one {what} matches \"{name}\": " + _some([_where(h, label) for h in hits]))
    raise LaptopError(f"No {what} called \"{name}\" here. " + _some([label(o) for o in options]))


def _where(o, label) -> str:
    return str(o.path) if isinstance(o, Project) else label(o)


def _some(names: list[str]) -> str:
    return ", ".join(names[:25]) + (f" and {len(names) - 25} more" if len(names) > 25 else "") if names else "None found."


def project(name: str) -> Project:
    found = projects()
    for p in found:
        if name.strip() and str(p.path).lower() == name.strip().lower():
            return p
    return pick(name, found)


# --- running git ---------------------------------------------------------------------------------------------------

def git(cwd: Path, *args: str, timeout: float = READ_TIMEOUT, stdin: str | None = None, sign_in: bool = False,
        ok: tuple[int, ...] = (0,)) -> str:
    env = {**os.environ, "GIT_TERMINAL_PROMPT": "0", "GIT_LITERAL_PATHSPECS": "1", "GIT_PAGER": "cat", "GIT_EDITOR": "true",
           "LC_ALL": "C.UTF-8"}
    if not sign_in:
        env |= {"GCM_INTERACTIVE": "never", "GIT_OPTIONAL_LOCKS": "0"}
    try:
        r = subprocess.run(["git", "-c", "core.fsmonitor=false", "-c", "core.quotepath=false", *args], cwd=cwd, env=env, timeout=timeout,
                           capture_output=True, input=(stdin or "").encode(), creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except FileNotFoundError:
        raise LaptopError("Git isn't installed on this computer. Get it from https://git-scm.com/downloads.")
    except subprocess.TimeoutExpired:
        raise LaptopError(f"Git took longer than {int(timeout)} seconds, so it was stopped.")
    out, err = r.stdout.decode(errors="replace"), r.stderr.decode(errors="replace")
    if r.returncode not in ok:
        raise LaptopError(explain(no_password(err or out)))
    return no_password(out or (err if sign_in else ""))


def no_password(text: str) -> str:
    """Remote addresses can carry a token (https://name:token@host)."""
    return re.sub(r"(https?://)[^/@\s]+@", r"\1", text)


def explain(err: str) -> str:
    low = err.lower()
    if any(s in low for s in ("authentication failed", "could not read username", "terminal prompts disabled", "invalid username or", "403")):
        return "GitHub didn't accept this computer's sign-in. Sign in to GitHub again (GitHub Desktop or `gh auth login`), then try again."
    if "non-fast-forward" in low or "fetch first" in low:
        return "GitHub has newer commits than this computer. Pull first, then push."
    if "not possible to fast-forward" in low or "divergent" in low:
        return "This computer and GitHub both have new commits, so a simple pull can't join them. Nothing was changed."
    return "Git said: " + (err.strip()[-600:] or "it failed without a reason.")


def clip(text: str, n: int = MAX_TEXT) -> str:
    return text if len(text) <= n else text[:n] + "\n... (cut, there is more)"


# --- reading -------------------------------------------------------------------------------------------------------

def branch(p: Project) -> str:
    return git(p.path, "symbolic-ref", "--short", "-q", "HEAD", ok=(0, 1)).strip()


def changed(p: Project) -> list[tuple[str, str]]:
    """(state, file) for everything that differs from the last commit, new files included."""
    raw = git(p.path, "status", "--porcelain", "-z", "--no-renames", "--untracked-files=all")
    return [(x[:2].strip(), x[3:]) for x in raw.split("\0") if len(x) > 3]


def status(p: Project) -> str:
    head = git(p.path, "status", "--short", "--branch", "--no-renames", "--untracked-files=no").splitlines()[:1]
    files = changed(p)
    words = {"M": "changed", "A": "added", "D": "deleted", "??": "new"}
    lines = [f"  {words.get(s, s)}: {f}" for s, f in files[:40]]
    return "\n".join([f"{p.name} ({p.path})", "Branch: " + (head[0].removeprefix("## ") if head else "?"),
                      f"{len(files)} changed files." if files else "Nothing changed since the last commit.", *lines])


def log(p: Project, n: int = 10) -> str:
    return git(p.path, "log", f"-{max(1, min(n, 30))}", "--format=%h %ad %an: %s", "--date=short") or "No commits yet."


def branches(p: Project) -> str:
    return git(p.path, "branch", "-a", "--sort=-committerdate", "--format=%(HEAD) %(refname:short) (%(committerdate:relative))")


def diff(p: Project, file: str = "") -> str:
    names = [f for f in git(p.path, "diff", "HEAD", "--name-only", "-z", "--no-renames").split("\0") if f]
    if file:
        names = [f for f in names if f == file.replace("\\", "/")]
    show = [f for f in names if not is_secret(f)][:60]
    hidden = len([f for f in names if is_secret(f)])
    note = f"\n({hidden} files that may hold passwords are not shown.)" if hidden else ""
    if not show:
        return "No changes to show." + note
    opts = ("diff", "HEAD", "--no-ext-diff", "--no-textconv", "--no-renames", "--no-color")
    return clip(git(p.path, *opts, "--stat", "--", *show) + "\n" + git(p.path, *opts, "--", *show)) + note


def files(p: Project, folder: str = "") -> list[str]:
    want = folder.replace("\\", "/").strip("/. ")
    return [f for f in git(p.path, "ls-files", "-z").split("\0") if f and (not want or f.startswith(want + "/"))]


def tracked(p: Project, file: str) -> Path:
    """A file the person named, only if Git tracks it, it stays inside the project and it isn't a secret."""
    want = file.replace("\\", "/").strip().removeprefix("./")
    names = files(p)
    hits = [want] if want in names else [f for f in names if want and f.lower().endswith("/" + want.lower()) or f.lower() == want.lower()]
    if not hits:
        raise LaptopError(f"{p.name} has no file \"{file}\" that Git tracks.")
    if len(hits) > 1:
        raise LaptopError("More than one file matches: " + _some(hits))
    if is_secret(hits[0]):
        raise LaptopError(f"{hits[0]} may hold passwords or keys, so RepairMind doesn't open it.")
    full = (p.path / hits[0]).resolve()
    if not full.is_relative_to(p.path.resolve()) or not full.is_file():
        raise LaptopError(f"{hits[0]} isn't a normal file inside the project.")
    return full


def read(p: Project, file: str, line: int = 1) -> str:
    full = tracked(p, file)
    with full.open("rb") as f:
        data = f.read(2_000_000)
    if b"\0" in data[:4000]:
        raise LaptopError(f"{full.name} isn't a text file.")
    lines = data.decode(errors="replace").splitlines()
    start = max(1, line)
    return f"{full.relative_to(p.path.resolve()).as_posix()}, from line {start} of {len(lines)}:\n" + clip("\n".join(lines[start - 1:]))


def search(p: Project, text: str) -> str:
    if len(text.strip()) < 2:
        raise LaptopError("What should I search for?")
    # -z ends the file name with a NUL, so a name can't be mistaken for part of the match
    raw = git(p.path, "grep", "-n", "-I", "-i", "-z", "--no-color", "--no-textconv", "--fixed-strings", "-e", text, ok=(0, 1))
    hits = [x.split("\0", 2) for x in raw.splitlines()]
    lines = [f"{h[0]}:{h[1]}: {h[2].strip()[:200]}" for h in hits if len(h) == 3 and not is_secret(h[0])]
    return clip("\n".join(lines[:60])) if lines else f"\"{text}\" isn't in {p.name}."
