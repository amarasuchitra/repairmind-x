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
