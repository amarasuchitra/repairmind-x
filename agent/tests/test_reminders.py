"""Tasks and reminders: what the person said becomes the right time, each one rings once, and nothing is lost."""

import asyncio
import json
import time
from datetime import datetime

import pytest
from fastapi.testclient import TestClient

from repairmind import token_server
from repairmind.agent import Mechanic
from repairmind.coach.live import Coach
from repairmind.guide import agent as guide, live
from repairmind.guide.schema import GuideTurn
from repairmind.reminders import api, popup, store, voice
from repairmind.session import RepairSession

NOW = datetime(2026, 12, 22, 20, 43).timestamp()  # a Tuesday


def at(*a):
    return datetime(*a).timestamp()


def only(now=NOW):
    items = store.load_all(now)
    assert len(items) == 1
    return items[0]


@pytest.mark.parametrize("args,want", [
    ({"in_minutes": "20"}, NOW + 1200),
    ({"day": "tomorrow", "time": "17:30"}, at(2026, 12, 23, 17, 30)),
    ({"day": "tomorrow", "time": "5:30 pm"}, at(2026, 12, 23, 17, 30)),
    ({"day": "Friday"}, at(2026, 12, 25, 9, 0)),
    ({"day": "next tuesday", "time": "08:00"}, at(2026, 12, 29, 8, 0)),
    ({"time": "08:00"}, at(2026, 12, 23, 8, 0)),  # eight has passed today
    ({"time": "22:00"}, at(2026, 12, 22, 22, 0)),
    ({"day": "2027-02-28", "time": "12 am"}, at(2027, 2, 28, 0, 0)),
    ({}, None),
])
def test_what_they_said_becomes_a_time(args, want):
    assert store.resolve(args, NOW) == want


@pytest.mark.parametrize("args", [
    {"day": "today", "time": "08:00"}, {"day": "2026-12-01"}, {"day": "someday"}, {"time": "25:00"}, {"time": "9"},
    {"in_minutes": "-5"}, {"in_minutes": "nan"}, {"in_minutes": "soon"}, {"day": "2099-01-01"},
])
def test_a_time_that_makes_no_sense_is_refused_and_nothing_is_saved(args):
    with pytest.raises(store.ReminderError):
        store.act("add", {"text": "x", **args}, NOW)
    assert store.load_all(NOW) == []


def test_the_answer_names_the_day_and_time():
    out = store.act("add", {"text": "Check the glue", "day": "tomorrow", "time": "09:00", "about": "Desk fan"}, NOW)
    assert "Wed 23 Dec 2026 at 09:00 (in 12 hours)" in out
    assert "won't ring" in store.act("add", {"text": "Buy screws"}, NOW)


def test_each_time_rings_once_even_after_a_restart():
    store.act("add", {"text": "Glue", "in_minutes": "10"}, NOW)
    assert store.ring(NOW + 500) == []
    assert [r.text for r in store.ring(NOW + 601)] == ["Glue"]
    assert store.ring(NOW + 606) == []  # what rang is kept in the file
    store.act("snooze", {"id": "glue", "in_minutes": "5"}, NOW + 610)
    assert store.ring(NOW + 700) == []
    assert len(store.ring(NOW + 911)) == 1
    store.act("done", {"id": "glue"}, NOW + 920)
    assert store.ring(NOW + 99999) == []


def test_a_daily_one_rings_once_after_a_week_off_and_stays_on_its_hour():
    store.act("add", {"text": "Look at the leak", "day": "tomorrow", "time": "09:00", "repeat": "daily"}, NOW)
    later = at(2026, 12, 30, 12, 0)
    assert len(store.ring(later)) == 1
    assert only(later).at == at(2026, 12, 30, 9, 0)
    store.act("snooze", {"id": "leak"}, later)
    store.act("done", {"id": "leak"}, later + 700)
    assert only(later).due == at(2026, 12, 31, 9, 0)
    store.act("done", {"id": "leak"}, later + 800)  # done early: the next one is skipped, not rung again
    assert only(later).due == at(2027, 1, 1, 9, 0)


def test_repeats_cross_short_months_and_weekends():
    r = store.Reminder(id="aaaaaa", text="x", repeat="month", day_of_month=31)
    feb = store.following(r, at(2027, 1, 31, 9))
    assert feb == at(2027, 2, 28, 9) and store.following(r, feb) == at(2027, 3, 31, 9)
    r.every = 3
    assert store.following(r, at(2026, 12, 31, 9)) == at(2027, 3, 31, 9)
    r.repeat, r.every = "weekday", 1
    assert store.following(r, at(2026, 12, 25, 9)) == at(2026, 12, 28, 9)


def test_change_keeps_what_was_not_mentioned():
    store.act("add", {"text": "Clean filter", "day": "friday", "repeat": "monthly", "every": "3"}, NOW)
    store.act("change", {"id": "filter", "text": "Clean the AC filter"}, NOW)
    r = only()
    assert (r.text, r.repeat, r.every, r.at) == ("Clean the AC filter", "month", 3, at(2026, 12, 25, 9))
    store.act("change", {"id": r.id, "repeat": "none"}, NOW)
    assert only().repeat == "" and only().at == at(2026, 12, 25, 9)


def test_asking_twice_saves_once_and_unclear_ones_are_asked_about():
    for _ in range(2):
        store.act("add", {"text": "Order belt", "day": "friday"}, NOW)
    only()
    store.act("add", {"text": "Order motor", "day": "friday"}, NOW)
    with pytest.raises(store.ReminderError, match="(?s)Which one.*belt"):
        store.act("remove", {"id": "order"}, NOW)
    with pytest.raises(store.ReminderError):
        store.act("remove", {"id": "../../x"}, NOW)
    assert len(store.load_all(NOW)) == 2


def test_one_broken_file_does_not_hide_the_rest():
    store.act("add", {"text": "Keep me"}, NOW)
    (store.folder() / "bad.json").write_text("{", encoding="utf-8")
    assert only().text == "Keep me"


def test_a_misheard_remove_can_be_put_back():
    store.act("add", {"text": "Order belt", "day": "friday"}, NOW)
    store.act("remove", {"id": "belt"}, NOW)
    assert only().done and store.ring(at(2026, 12, 26, 9)) == []
    store.act("reopen", {"id": only().id}, NOW)
    assert only().due == at(2026, 12, 25, 9)
    store.act("remove", {"id": only().id}, NOW)
    store.act("remove", {"id": only().id}, NOW)
    assert store.load_all(NOW) == []


def test_finished_ones_leave_after_a_month():
    store.act("add", {"text": "Old"}, NOW)
    store.act("done", {"id": "old"}, NOW)
    assert len(store.load_all(NOW + 86400)) == 1
    assert store.load_all(NOW + 31 * 86400) == []


def test_the_calendar_file_repeats_and_escapes():
    store.act("add", {"text": "Oil; check, clean " + "ä" * 60, "day": "2027-01-31", "repeat": "monthly"}, NOW)
    text = store.ics(only())
    assert "DTSTART:20270131T090000" in text and "SUMMARY:Oil\\; check\\, clean" in text
    assert "BYMONTHDAY=28,29,30,31;BYSETPOS=-1" in text.replace("\r\n ", "")
    assert all(len(x.encode()) <= 75 for x in text.split("\r\n"))


def test_the_api_saves_lists_and_explains_mistakes():
    c = TestClient(token_server.app)
    r = c.post("/api/reminders/do", json={"action": "add", "args": {"text": "Glue", "in_minutes": "30"}}).json()
    assert r["ok"] and r["items"][0]["text"] == "Glue"
    bad = c.post("/api/reminders/do", json={"action": "add", "args": {"text": "Glue", "day": "never"}})
    assert bad.status_code == 200 and not bad.json()["ok"] and len(bad.json()["items"]) == 1
    rid = r["items"][0]["id"]
    assert c.get(f"/api/reminders/{rid}.ics").headers["content-type"].startswith("text/calendar")
    assert c.get("/api/reminders/ffffff.ics").status_code == 404


def test_the_server_rings_by_itself_while_it_runs(monkeypatch):
    shown = []
    monkeypatch.setattr(popup, "show", lambda title, body: shown.append((title, body)) or True)
    monkeypatch.setattr(api, "LOOK_EVERY_S", 0.02)
    store.act("add", {"text": "Glue", "about": "Fan", "in_minutes": "1"}, time.time() - 3600)
    with TestClient(token_server.app):
        time.sleep(0.4)
    assert len(shown) == 1 and shown[0][0] == "Glue" and "Fan · Was due" in shown[0][1]


def test_the_words_never_become_part_of_the_command(monkeypatch):
    calls = []

    def run(cmd, **kw):
        calls.append((cmd, kw))
        return type("R", (), {"returncode": 3, "stderr": "notifications are off"})()

    monkeypatch.setattr(popup, "available", lambda: True)
    monkeypatch.setattr(popup, "problem", "")
    monkeypatch.setattr(popup.subprocess, "run", run)
    evil = "'; Remove-Item C:\\ #\x07"
    assert popup.show(evil, "b") is False
    cmd, kw = calls[0]
    assert "Remove-Item" not in " ".join(cmd) and kw["env"]["RMX_POP_TITLE"] == "'; Remove-Item C:\\ # "
    assert api.everything()["popups"] is False and "off" in api.everything()["popup_problem"]


def test_only_a_disabled_setting_stops_the_pop_up():
    # before its first pop-up, Windows has no setting for the app and answers with nothing at all
    assert "$set -like 'Disabled*'" in popup.SCRIPT and "-ne 'Enabled'" not in popup.SCRIPT


def test_the_assistant_knows_the_time_and_the_list(monkeypatch):
    store.act("add", {"text": "Order belt", "day": "tomorrow"})
    seen = []

    async def parse(system, images, text, *a, **kw):
        seen.append(text)
        return guide.checker.Result(GuideTurn(say="ok"))

    monkeypatch.setattr(guide.checker, "provider", lambda: "gemini")
    monkeypatch.setattr(guide.checker, "parse", parse)
    asyncio.run(guide.turn(guide.TurnRequest(messages=[{"role": "user", "text": "hi"}])))
    for prompt in (seen[0], live.instructions("", "", "")):
        assert "NOW: " in prompt and "Order belt" in prompt
    assert GuideTurn.model_validate({"say": "", "actions": [{"tool": "reminders"}]})


def test_the_live_calls_have_the_same_tool():
    tool = voice.tool(lambda: "Desk fan")
    assert "Saved" in asyncio.run(tool(None, action="add", text="Check glue", in_minutes=30))
    assert only(time.time()).about == "Desk fan"
    assert asyncio.run(tool(None, action="add", text="x", day="someday")).startswith("Not saved")
    for a in (Mechanic(None, RepairSession(session_id="t")), Coach(None, None, None)):
        assert "reminder" in json.dumps([t.info.name for t in a.tools])
