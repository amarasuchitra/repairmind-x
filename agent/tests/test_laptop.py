"""Laptop access: what may be read, what needs a tap, and who may ask. Runs real Git on throwaway projects."""

import subprocess

import httpx
import pytest
from fastapi.testclient import TestClient

from repairmind.laptop import actions, api, apps, github, projects
from repairmind.laptop.projects import LaptopError

LOCAL = {"Origin": "http://localhost:5173"}


def run(cwd, *args):
    return subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True, text=True).stdout.strip()


@pytest.fixture
def place(tmp_path, monkeypatch):
    """A projects folder with one project, "robot", whose GitHub is a bare repository beside it."""
    for k, v in {"GIT_AUTHOR_NAME": "T", "GIT_AUTHOR_EMAIL": "t@example.com", "GIT_COMMITTER_NAME": "T", "GIT_COMMITTER_EMAIL": "t@example.com"}.items():
        monkeypatch.setenv(k, v)
    code = tmp_path / "code"
    robot = code / "robot"
    robot.mkdir(parents=True)
    run(tmp_path, "init", "-q", "--bare", "-b", "main", "hub.git")
    run(robot, "init", "-q", "-b", "main")
    (robot / "main.py").write_text("speed = 1\n", encoding="utf-8")
    (robot / ".env").write_text("KEY=hunter2\n", encoding="utf-8")
    run(robot, "add", "-A")
    run(robot, "commit", "-qm", "first")
    run(robot, "remote", "add", "origin", str(tmp_path / "hub.git"))
    run(robot, "push", "-qu", "origin", "main")
    monkeypatch.setenv("RMX_LAPTOP_FOLDERS", str(code))
    monkeypatch.setattr(projects, "_cache", None)
    return robot


@pytest.fixture
def desk(tmp_path, monkeypatch):
    d = actions.Desk(tmp_path / "s")
    d.switch(True)
    monkeypatch.setattr(api, "desk", d)
    return d


@pytest.fixture
def client():
    from repairmind.token_server import app
    return TestClient(app, client=("127.0.0.1", 5000))


def test_only_the_laptops_own_page_gets_in(client, desk):
    ok = lambda **h: client.post("/api/laptop/status", json={}, headers=h).status_code  # noqa: E731
    assert ok(**LOCAL) == 200
    assert ok(**LOCAL, **{"X-Forwarded-For": "::ffff:127.0.0.1"}) == 200
    assert ok() == 403  # not a page
    assert ok(Origin="https://evil.example") == 403
    assert ok(Origin="http://192.168.1.5:5173") == 403
    assert ok(**LOCAL, **{"X-Forwarded-For": "192.168.1.9"}) == 403  # a phone, through the web server
    assert ok(**LOCAL, **{"X-Forwarded-For": "127.0.0.1, 192.168.1.9"}) == 403  # a phone pretending
    from repairmind.token_server import app
    assert TestClient(app, client=("192.168.1.9", 5000)).post("/api/laptop/status", json={}, headers=LOCAL).status_code == 403


def test_off_until_turned_on(client, desk, place, monkeypatch):
    desk.switch(False)
    r = client.post("/api/laptop/do", json={"action": "list_projects"}, headers=LOCAL).json()
    assert r["off"] and "robot" not in r["text"]
    client.post("/api/laptop/switch", json={"on": True}, headers=LOCAL)
    assert "robot" in client.post("/api/laptop/do", json={"action": "list_projects"}, headers=LOCAL).json()["text"]
    monkeypatch.setenv("RMX_LAPTOP", "0")
    assert client.post("/api/laptop/do", json={"action": "list_projects"}, headers=LOCAL).json()["off"]


def test_looking_needs_no_card(desk, place):
    (place / "main.py").write_text("speed = 2\n", encoding="utf-8")
    assert "changed: main.py" in desk.do("git_status", {"project": "Robot"})
    assert "+speed = 2" in desk.do("git_diff", {"project": "robot"})
    assert "first" in desk.do("git_log", {"project": "robot"})
    assert "speed = 2" in desk.do("read_file", {"project": "robot", "file": "main.py"})
    assert "main.py:1" in desk.do("search_files", {"project": "robot", "text": "SPEED"})
    assert not desk.waiting


def test_passwords_are_never_read_shown_or_committed(desk, place):
    (place / ".env").write_text("KEY=hunter3\n", encoding="utf-8")
    (place / "main.py").write_text("speed = 2\n", encoding="utf-8")
    assert "hunter" not in desk.do("git_diff", {"project": "robot"})
    assert "hunter" not in desk.do("search_files", {"project": "robot", "text": "hunter"}).replace('"hunter"', "")
    with pytest.raises(LaptopError, match="passwords"):
        desk.do("read_file", {"project": "robot", "file": ".env"})
    ask = desk.do("git_commit", {"project": "robot", "message": "faster"})
    desk.answer(ask.id, True)
    assert run(place, "show", "--name-only", "--format=", "HEAD") == "main.py"
    for name in ("a/.env.local", "id_rsa", "x.pem", "config/credentials.json", ".npmrc"):
        assert projects.is_secret(name)
    for name in (".env.example", "keys.md", "environment.py"):
        assert not projects.is_secret(name)


def _link(place, target):
    try:
        (place / "link.txt").symlink_to(target)
    except OSError:
        pytest.skip("Windows needs developer mode to make links")


def test_reading_stays_inside_the_project(desk, place, tmp_path):
    (tmp_path / "private.txt").write_text("no", encoding="utf-8")
    _link(place, tmp_path / "private.txt")
    (place / "new.txt").write_text("not tracked", encoding="utf-8")
    run(place, "add", "link.txt")
    for f in ("../../private.txt", str(tmp_path / "private.txt"), "link.txt", "new.txt", ".git/config"):
        with pytest.raises(LaptopError):
            desk.do("read_file", {"project": "robot", "file": f})


def test_commit_and_push_wait_for_the_tap(desk, place, tmp_path):
    (place / "main.py").write_text("speed = 2\n", encoding="utf-8")
    (place / "extra file.py").write_text("x = 1\n", encoding="utf-8")
    ask = desk.do("git_commit", {"project": "robot", "message": "--amend"})
    assert {"main.py", "extra file.py"} <= set(ask.lines)
    assert run(place, "log", "--format=%s") == "first"  # asking changes nothing
    (place / "later.py").write_text("y = 1\n", encoding="utf-8")  # made after the card, so it wasn't on it
    assert "Committed 2 files" in desk.answer(ask.id, True)
    assert run(place, "log", "--format=%s").splitlines() == ["--amend", "first"]
    assert "later.py" in run(place, "status", "--porcelain")
    with pytest.raises(LaptopError, match="ran out"):
        desk.answer(ask.id, True)  # one tap, one run

    push = desk.do("git_push", {"project": "robot"})
    hub = tmp_path / "hub.git"
    assert "1 new commits:" in push.lines and run(hub, "log", "--format=%s", "main") == "first"
    desk.answer(push.id, True)
    assert run(hub, "log", "--format=%s", "main").splitlines()[0] == "--amend"


def test_saying_no_waiting_too_long_or_turning_off_does_nothing(desk, place):
    (place / "main.py").write_text("speed = 2\n", encoding="utf-8")
    a = {"project": "robot", "message": "m"}
    assert "Nothing was done" in desk.answer(desk.do("git_commit", a).id, False)
    late = desk.do("git_commit", a)
    late.until = 0
    with pytest.raises(LaptopError):
        desk.answer(late.id, True)
    gone = desk.do("git_commit", a)
    desk.switch(False)
    with pytest.raises(LaptopError):
        desk.answer(gone.id, True)
    assert run(place, "log", "--format=%s") == "first"


def test_push_stops_if_the_project_moved_on(desk, place):
    push = desk.do("git_push", {"project": "robot"})
    (place / "main.py").write_text("speed = 3\n", encoding="utf-8")
    run(place, "commit", "-qam", "unseen")
    with pytest.raises(LaptopError, match="changed since"):
        desk.answer(push.id, True)


def test_pull_and_branches(desk, place, tmp_path):
    run(tmp_path, "clone", "-q", "hub.git", "other")
    (tmp_path / "other" / "b.py").write_text("b\n", encoding="utf-8")
    run(tmp_path / "other", "add", "-A")
    run(tmp_path / "other", "commit", "-qm", "theirs")
    run(tmp_path / "other", "push", "-q")
    desk.answer(desk.do("git_pull", {"project": "robot"}).id, True)
    assert (place / "b.py").exists()
    desk.answer(desk.do("git_branch", {"project": "robot", "branch": "try-it"}).id, True)
    assert run(place, "branch", "--show-current") == "try-it"
    assert desk.do("git_branch", {"project": "robot", "branch": "main"}).title.startswith("Switch")
    for bad in ("--orphan", "a..b", "a b"):
        with pytest.raises(LaptopError):
            desk.do("git_branch", {"project": "robot", "branch": bad})


def test_every_action_that_does_something_is_a_card():
    assert not set(actions.LOOK) & set(actions.DO)
    assert all(not k.startswith("open_") and k not in ("git_commit", "git_push", "git_pull", "git_branch", "git_clone") for k in actions.LOOK)


APPS = '[{"Name":"Google Chrome","AppID":"Chrome"},{"Name":"Calculator","AppID":"Microsoft.WindowsCalculator_8wekyb3d8bbwe!App"},' \
       '{"Name":"Uninstall Node.js","AppID":"x"},{"Name":"Node.js website","AppID":"https://nodejs.org/"},' \
       '{"Name":"Visual Studio Code","AppID":"Microsoft.VisualStudioCode"},{"Name":"Visual Studio Installer","AppID":"y"}]'


def test_apps_come_from_the_start_menu_only(desk, monkeypatch):
    found = apps.parse(APPS)
    assert [a.name for a in found] == ["Calculator", "Google Chrome", "Visual Studio Code", "Visual Studio Installer"]
    monkeypatch.setattr(apps, "installed", lambda: found)
    started = []
    monkeypatch.setattr(apps, "_start", started.append)
    assert apps.find("vs code").name == "Visual Studio Code"
    ask = desk.do("open_app", {"app": "chrome"})
    assert ask.title == "Open Google Chrome" and not started
    desk.answer(ask.id, True)
    assert started == [["explorer.exe", "shell:AppsFolder\\Chrome"]]
    for bad in ("powershell -c calc", "visual studio", ""):
        with pytest.raises(LaptopError):
            desk.do("open_app", {"app": bad})


def test_files_and_links_that_could_run_something_are_refused(desk, place):
    (place / "go.bat").write_text("x", encoding="utf-8")
    run(place, "add", "go.bat")
    with pytest.raises(LaptopError, match="could run"):
        desk.do("open_file", {"project": "robot", "file": "go.bat"})
    for bad in ("file:///C:/x.exe", "http://a.example", "javascript:alert(1)", "https://github.com@evil.example/", "https://a.example/ --x"):
        with pytest.raises(LaptopError):
            desk.do("open_link", {"url": bad})
    assert desk.do("open_link", {"url": "https://github.com/a/b"}).lines == ["https://github.com/a/b"]


def test_a_token_in_the_remote_address_stays_hidden(desk, place):
    run(place, "remote", "set-url", "origin", "https://me:ghp_secret@github.com/me/robot.git")
    assert "ghp_secret" not in " ".join(desk.do("git_push", {"project": "robot"}).lines)


def _github(files):
    def answer(req):
        assert req.url.host == "api.github.com"
        return files.get(req.url.path, httpx.Response(404))
    return httpx.AsyncClient(transport=httpx.MockTransport(answer))


def test_github_links():
    import asyncio
    assert github.parse("https://github.com/a/b.git") == ("a", "b", "", "")
    assert github.parse("github.com/a/b/blob/dev/src/x.py") == ("a", "b", "dev", "src/x.py")
    for bad in ("https://evil.example/a/b", "https://github.com/a", "https://github.com/../x", "https://github.com/a/b/tree/main/../../.."):
        with pytest.raises(LaptopError):
            github.parse(bad)
    files = {"/repos/a/b": httpx.Response(200, json={"description": "A robot", "default_branch": "main"}),
             "/repos/a/b/contents/": httpx.Response(200, json=[{"name": "src", "type": "dir"}, {"name": "x.py", "type": "file"}]),
             "/repos/a/b/readme": httpx.Response(200, text="# Hello")}
    out = asyncio.run(github.read("https://github.com/a/b", client=_github(files)))
    assert "A robot" in out and "src/" in out and "# Hello" in out
    with pytest.raises(LaptopError, match="private or the link is wrong"):
        asyncio.run(github.read("https://github.com/a/zzz", client=_github({})))
