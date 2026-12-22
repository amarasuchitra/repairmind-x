"""What the assistant may do on the laptop. Looking happens straight away; anything that opens, changes, downloads or
sends something only becomes a card, and runs when the person taps Allow on it.

The model can ask, never approve: the approval id goes to the page, not into the model's tool result, and what runs is
exactly what the card showed because it is kept here rather than sent back.
"""

from __future__ import annotations

import json
import os
import secrets
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable

from . import apps, github, projects
from .projects import LaptopError, git

ASK_SECONDS = 180.0
MAX_WAITING = 5
MAX_COMMIT = 300


@dataclass
class Ask:
    title: str
    lines: list[str]
    button: str
    run: Callable[[], str]
    id: str = field(default_factory=lambda: secrets.token_urlsafe(18))
    until: float = field(default_factory=lambda: time.monotonic() + ASK_SECONDS)


def _need(a: dict[str, str], key: str, what: str) -> str:
    v = a.get(key, "").strip()
    if not v:
        raise LaptopError(f"Missing {key}: {what}.")
    return v


def _int(s: str, default: int) -> int:
    try:
        return int(float(s))
    except ValueError:
        return default


def _proj(a: dict[str, str]) -> projects.Project:
    return projects.project(a.get("project", ""))


# --- looking: no approval ------------------------------------------------------------------------------------------

def list_projects(a) -> str:
    found = projects.projects(fresh=True)
    return "\n".join(f"{p.name}: {p.path}" for p in found[:80]) or "No Git projects found in " + ", ".join(map(str, projects.roots()))


def list_files(a) -> str:
    p = _proj(a)
    names = projects.files(p, a.get("folder", ""))
    return f"{len(names)} files in {p.name}:\n" + projects.clip("\n".join(names[:200])) if names else "No files there."


LOOK: dict[str, Callable[[dict[str, str]], str]] = {
    "list_projects": list_projects,
    "git_status": lambda a: projects.status(_proj(a)),
    "git_log": lambda a: projects.log(_proj(a), _int(a.get("n", ""), 10)),
    "git_branches": lambda a: projects.branches(_proj(a)),
    "git_diff": lambda a: projects.diff(_proj(a), a.get("file", "")),
    "list_files": list_files,
    "read_file": lambda a: projects.read(_proj(a), _need(a, "file", "which file"), _int(a.get("line", ""), 1)),
    "search_files": lambda a: projects.search(_proj(a), a.get("text", "")),
    "list_apps": lambda a: ", ".join(x.name for x in apps.installed()),
}


# --- doing: always a card ------------------------------------------------------------------------------------------

def ask_open_app(a) -> Ask:
    name = _need(a, "app", "which app")
    if a.get("project"):
        p = _proj(a)
        if name.strip().lower() in ("vscode", "vs code", "code", "visual studio code"):
            return Ask(f"Open {p.name} in Visual Studio Code", [str(p.path)], "Open", lambda: apps.open_in_vscode(p.path) or f"Opened {p.name} in VS Code.")
        if name.strip().lower() in ("explorer", "file explorer", "files"):
            return ask_open_folder(a)
        raise LaptopError("Only VS Code and File Explorer can be opened on a project. Open the app without a project instead.")
    app = apps.find(name)
    return Ask(f"Open {app.name}", [], "Open", lambda: apps.open_app(app) or f"Asked Windows to open {app.name}.")


def ask_open_folder(a) -> Ask:
    p = _proj(a)
    return Ask(f"Open the {p.name} folder", [str(p.path)], "Open", lambda: apps.open_folder(p.path) or f"Opened the {p.name} folder.")


def ask_open_file(a) -> Ask:
    p = _proj(a)
    f = projects.tracked(p, _need(a, "file", "which file"))
    apps.check_file(f)
    return Ask(f"Open {f.name}", [str(f)], "Open", lambda: apps.open_file(f) or f"Asked Windows to open {f.name}.")


def ask_open_link(a) -> Ask:
    url = apps.check_link(_need(a, "url", "the web address"))
    return Ask("Open this page in your browser", [url], "Open", lambda: apps.open_link(url) or f"Opened {url}.")


def ask_commit(a) -> Ask:
    p = _proj(a)
    message = _need(a, "message", "a short commit message")[:1000]
    everything = projects.changed(p)
    names = [f for _, f in everything if not projects.is_secret(f)]
    left = [f for _, f in everything if projects.is_secret(f)]
    if len(names) > MAX_COMMIT:
        raise LaptopError(f"{len(names)} files changed, too many to check on one card. Folders like node_modules may be missing from .gitignore.")
    if not names:
        raise LaptopError("Nothing to commit" + (": the only changed files may hold passwords." if left else "."))
    at = projects.branch(p)
    lines = [f"Message: {message}", f"Branch: {at or '(none)'}", f"{len(names)} files:", *names]
    if left:
        lines.append("Left out, may hold passwords: " + ", ".join(left))

    def run() -> str:
        if projects.branch(p) != at:
            raise LaptopError("The branch changed since you were asked, so nothing was committed.")
        paths = "\0".join(names)
        by_list = ("--pathspec-from-file=-", "--pathspec-file-nul")
        git(p.path, "add", "-A", *by_list, stdin=paths, sign_in=True)
        git(p.path, "commit", "-m", message, *by_list, stdin=paths, sign_in=True, timeout=projects.NET_TIMEOUT)
        return f"Committed {len(names)} files to {p.name}: " + projects.log(p, 1).strip()

    return Ask(f"Commit to {p.name}", lines, "Commit", run)


def _remote(p: projects.Project) -> str:
    names = git(p.path, "remote").split()
    if not names:
        raise LaptopError(f"{p.name} isn't connected to GitHub yet (it has no remote).")
    return "origin" if "origin" in names else names[0]


def ask_push(a) -> Ask:
    p = _proj(a)
    at = projects.branch(p)
    if not at:
        raise LaptopError("The project isn't on a branch, so there is nothing to push.")
    remote = _remote(p)
    head = git(p.path, "rev-parse", "HEAD").strip()
    new = git(p.path, "log", "--format=%h %s", "HEAD", "--not", f"--remotes={remote}").splitlines()
    lines = [f"Branch: {at}", "To: " + git(p.path, "remote", "get-url", "--push", remote).strip(),
             f"{len(new)} new commits:" if new else "No commits that GitHub hasn't seen, as far as this computer knows.", *new]

    def run() -> str:
        if projects.branch(p) != at or git(p.path, "rev-parse", "HEAD").strip() != head:
            raise LaptopError("The project changed since you were asked, so nothing was pushed.")
        # never forced: GitHub refuses if it has commits this computer doesn't
        git(p.path, "push", "--set-upstream", remote, f"refs/heads/{at}:refs/heads/{at}", timeout=projects.NET_TIMEOUT, sign_in=True)
        return f"Pushed {at} of {p.name} to GitHub."

    return Ask(f"Push {p.name} to GitHub", lines, "Push", run)


def ask_pull(a) -> Ask:
    p = _proj(a)
    remote = _remote(p)
    lines = [f"Branch: {projects.branch(p) or '(none)'}", "From: " + git(p.path, "remote", "get-url", remote).strip(),
             "Only adds commits from GitHub. If your work and GitHub's have split, it stops and changes nothing."]
    return Ask(f"Pull {p.name} from GitHub", lines, "Pull",
               lambda: git(p.path, "pull", "--ff-only", timeout=projects.NET_TIMEOUT, sign_in=True).strip()[-1500:] or "Pulled.")


def _branch_name(p: projects.Project, name: str) -> str:
    name = name.strip()
    if name.startswith("-"):
        raise LaptopError(f"\"{name}\" can't be a branch name.")
    try:
        git(p.path, "check-ref-format", "--branch", name)
    except LaptopError:
        raise LaptopError(f"\"{name}\" can't be a branch name.")
    return name


def ask_branch(a) -> Ask:
    p = _proj(a)
    name = _branch_name(p, _need(a, "branch", "the branch name"))
    exists = bool(git(p.path, "branch", "--list", "--format=%(refname:short)", name).strip()
                  or git(p.path, "for-each-ref", "--format=%(refname)", f"refs/remotes/*/{name}").strip())
    args = ("switch", name) if exists else ("switch", "-c", name)
    return Ask(f"{'Switch to' if exists else 'Make a new'} branch in {p.name}",
               [f"Branch: {name}", f"Now on: {projects.branch(p) or '(none)'}", "The files on disk change to that branch's version." if exists else "Your files stay as they are."],
               "Switch" if exists else "Make branch", lambda: git(p.path, *args, sign_in=True).strip() or f"Now on {name}.")


def ask_clone(a) -> Ask:
    owner, repo, _, _ = github.parse(_need(a, "url", "the GitHub link"))
    where = projects.roots()
    if not where:
        raise LaptopError("There is no projects folder to put it in. Set RMX_LAPTOP_FOLDERS in agent/.env.")
    dest: Path = where[0] / repo
    if dest.exists():
        raise LaptopError(f"{dest} already exists.")
    url = f"https://github.com/{owner}/{repo}.git"

    def run() -> str:
        git(where[0], "clone", "--", url, str(dest), timeout=projects.NET_TIMEOUT, sign_in=True)
        projects.projects(fresh=True)
        return f"Cloned {owner}/{repo} to {dest}."

    return Ask(f"Download {owner}/{repo} from GitHub", [f"From: {url}", f"To: {dest}"], "Download", run)


DO: dict[str, Callable[[dict[str, str]], Ask]] = {
    "open_app": ask_open_app, "open_folder": ask_open_folder, "open_file": ask_open_file, "open_link": ask_open_link,
    "git_commit": ask_commit, "git_push": ask_push, "git_pull": ask_pull, "git_branch": ask_branch, "git_clone": ask_clone,
}


# --- the switch and the cards that are waiting ---------------------------------------------------------------------

class Desk:
    def __init__(self, folder: Path) -> None:
        self.file = folder / "laptop.json"
        self.waiting: dict[str, Ask] = {}
        self.lock = threading.Lock()

    def allowed(self) -> bool:
        return os.getenv("RMX_LAPTOP", "1") != "0"

    def on(self) -> bool:
        if not self.allowed():
            return False
        try:
            return json.loads(self.file.read_text(encoding="utf-8")).get("on") is True
        except (OSError, ValueError, AttributeError):
            return False

    def switch(self, on: bool) -> bool:
        self.file.parent.mkdir(parents=True, exist_ok=True)
        self.file.write_text(json.dumps({"on": on}), encoding="utf-8")
        with self.lock:
            self.waiting.clear()
        return self.on()

    def do(self, action: str, args: dict[str, str]) -> str | Ask:
        action = action.strip().lower()
        if action in LOOK:
            return LOOK[action](args)
        if action not in DO:
            raise LaptopError(f"Unknown laptop action \"{action}\". Use one of: {', '.join([*LOOK, *DO])}.")
        ask = DO[action](args)
        with self.lock:
            now = time.monotonic()
            live = [x for x in self.waiting.values() if x.until > now][-(MAX_WAITING - 1):]
            self.waiting = {x.id: x for x in [*live, ask]}
        return ask

    def answer(self, ask_id: str, ok: bool) -> str:
        with self.lock:
            ask = self.waiting.pop(ask_id, None)  # one tap, one run
        if ask is None or ask.until < time.monotonic():
            raise LaptopError("That request ran out, so nothing was done. Ask again.")
        if not ok:
            return f"The person said no to: {ask.title}. Nothing was done."
        if not self.on():
            raise LaptopError("Laptop access is off, so nothing was done.")
        return ask.run()
