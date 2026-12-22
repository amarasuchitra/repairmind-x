"""The hologram's 3D model of a device: what is kept, what is refused, and that drawn parts never move."""

import pytest
from fastapi.testclient import TestClient

from repairmind import checker, token_server
from repairmind.hologram import model


def part(name, **over):
    return {"name": name, "shape": "box", "size": [1, 1, 1], "position": [0, 0, 0], "out": [0, 1, 0], **over}


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setattr(model, "_cache", {})
    return TestClient(token_server.app)


def fake(monkeypatch, parts=None, error=""):
    calls = []

    async def parse(system, frames, text, schema, purpose, **kw):
        calls.append(text)
        return checker.Result(None, error=error) if error else checker.Result(model.Model(parts=[model.Part(**p) for p in parts]))

    monkeypatch.setattr(checker, "provider", lambda: "gemini")
    monkeypatch.setattr(checker, "parse", parse)
    return calls


def test_parts_that_cannot_be_drawn_are_dropped_and_the_answer_is_reused(client, monkeypatch):
    calls = fake(monkeypatch, [part("Front Cover"), part("motor"), part("belt", shape="torus", size=[1, 0.02]),
                               part("motor"), part("flat", size=[1, 0, 1]), part("short", size=[1]), part("lost", position=[0])])
    r = client.post("/api/hologram", json={"device": "Bread maker", "words": ["Worn belt"]})
    assert r.status_code == 200, r.text
    assert [p["name"] for p in r.json()["parts"]] == ["front_cover", "motor", "belt"]
    assert "Worn belt" in calls[0]
    client.post("/api/hologram", json={"device": "bread  maker"})
    assert len(calls) == 1


def test_parts_on_screen_stay_put_when_one_is_added(client, monkeypatch):
    fake(monkeypatch, [part("motor", position=[2, 2, 2]), part("paddle")])
    have = [part("motor"), part("cover")]
    parts = client.post("/api/hologram", json={"device": "Bread maker", "words": ["Remove the paddle"], "have": have}).json()["parts"]
    assert [p["name"] for p in parts] == ["motor", "cover", "paddle"]
    assert parts[0]["position"] == [0, 0, 0]


def test_devices_for_a_professional_get_no_picture_of_the_inside(client, monkeypatch):
    calls = fake(monkeypatch, [part("a"), part("b"), part("c")])
    assert client.post("/api/hologram", json={"device": "Microwave oven"}).status_code == 422
    assert calls == []


def test_without_a_model_or_with_a_failed_one_it_says_so(client, monkeypatch):
    fake(monkeypatch, error="busy")
    assert client.post("/api/hologram", json={"device": "Bread maker"}).status_code == 502
    monkeypatch.setattr(checker, "provider", lambda: None)
    assert client.post("/api/hologram", json={"device": "Bread maker"}).status_code == 503


def test_a_step_is_read_for_safety_before_it_is_acted_out(client):
    def ok(device, *steps):
        return client.post("/api/hologram/check", json={"device": device, "steps": list(steps)}).json()["ok"]

    assert ok("bicycle wheel", "Pull the inner tube out of the tyre")
    assert ok("desk fan", "Remove the front guard")
    assert not ok("microwave oven", "Remove the cover")
    assert not ok("phone", "Pry out the swollen battery")


def test_every_voice_and_chat_knows_it_can_show_a_hologram():
    from repairmind.coach.prompt import COACH_INSTRUCTIONS
    from repairmind.guide import live
    from repairmind.guide.agent import SYSTEM
    from repairmind.prompts import MECHANIC_INSTRUCTIONS

    assert "show_hologram" in live.TOOLS
    for text in (SYSTEM, MECHANIC_INSTRUCTIONS):
        assert "You CAN show" in text and "show_hologram" in text
    assert "hologram" in COACH_INSTRUCTIONS


def test_the_mechanic_opens_the_hologram_only_for_a_job_that_is_safe_to_show():
    import asyncio

    from repairmind.agent import TOPIC_HOLO, Mechanic

    class Fake:
        def __init__(self, **over):
            self.sent = []
            self.state = type("S", (), {"ui_state": lambda _: {"device": "fan", "risk_level": "amber", "hazard": "",
                                                               "escalated": False, "steps": [], **over}})()

        async def publish(self, topic, payload):
            self.sent.append(topic)

    def call(**over):
        f = Fake(**over)
        return asyncio.run(Mechanic.show_hologram.__wrapped__(f, None)), f.sent

    assert call()[1] == [TOPIC_HOLO]
    for over in ({"risk_level": "red"}, {"hazard": "smoke"}, {"escalated": True}, {"device": ""}):
        assert call(**over)[1] == []
