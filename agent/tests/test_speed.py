"""Live-call speed: timing records, live-call limits, parallel step checks and reused API clients."""

import asyncio
import time

import pytest
from pydantic import BaseModel

from repairmind import checker, timing, vision
from repairmind.session import RepairSession


class Out(BaseModel):
    ok: bool


@pytest.fixture
def gemini_only(monkeypatch):
    for k in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "GOOGLE_API_KEY", "GEMINI_API_KEY", "RMX_CHECK_PROVIDER"):
        monkeypatch.delenv(k, raising=False)
    monkeypatch.setenv("GOOGLE_API_KEY", "g")


# ---- timing ---------------------------------------------------------------------------------------------------

def test_stage_records_time_and_details():
    rows: list[dict] = []
    with timing.stage(rows, "read_label", model="m1") as st:
        st.note(tries=2)
    assert rows[0]["stage"] == "read_label" and rows[0]["ok"] is True
    assert rows[0]["model"] == "m1" and rows[0]["tries"] == 2 and rows[0]["ms"] >= 0


def test_stage_marks_an_exception_as_failed():
    rows: list[dict] = []
    with pytest.raises(RuntimeError):
        with timing.stage(rows, "point_at"):
            raise RuntimeError("boom")
    assert rows[0]["ok"] is False


def test_report_gives_median_p95_and_failures_slowest_first():
    rows: list[dict] = []
    for ms in range(1, 101):  # 1..100 ms
        timing.record(rows, "check", float(ms), ok=ms != 100)
    timing.record(rows, "fast", 1.0)
    rep = timing.report(rows)
    assert list(rep) == ["check", "fast"]
    assert rep["check"]["count"] == 100 and rep["check"]["failed"] == 1
    assert rep["check"]["p50_ms"] == 50 and rep["check"]["p95_ms"] == 95 and rep["check"]["max_ms"] == 100
    assert "check" in timing.report_text(rep)


def test_timings_are_capped_and_saved_with_the_session(tmp_path):
    s = RepairSession(session_id="t1")
    for _ in range(timing.MAX_KEPT + 50):
        timing.record(s.timings, "x", 1.0)
    assert len(s.timings) == timing.MAX_KEPT
    loaded = RepairSession.load(s.save(tmp_path))
    assert len(loaded.timings) == timing.MAX_KEPT
    assert timing.write_report(tmp_path, "t1", s.timings).exists()


def test_old_session_files_without_timings_still_load(tmp_path):
    path = RepairSession(session_id="old").save(tmp_path)
    raw = path.read_text(encoding="utf-8").replace('"timings": [],', "").replace(',\n  "timings": []', "")
    path.write_text(raw, encoding="utf-8")
    assert RepairSession.load(path).timings == []


# ---- live-call limits ----------------------------------------------------------------------------------------

def test_live_checks_use_short_timeouts_and_report_time(monkeypatch, gemini_only):
    seen = []

    async def fake_gemini(system, frames, text, schema, timeout, model=""):
        seen.append(timeout)
        return checker.Result(schema(ok=True))

    monkeypatch.setattr(checker, "_gemini", fake_gemini)
    res = asyncio.run(checker.parse("s", [], "t", Out, "vision", timeout=30, live=True))
    assert res.parsed and res.tries == 1 and res.seconds >= 0
    assert seen[-1] <= checker.LIVE_TIMEOUT["vision"]
    asyncio.run(checker.parse("s", [], "t", Out, "vision", timeout=30))
    assert seen[-1] == 30  # outside a call (the build guide's photo check) the long limit stays


def test_a_busy_model_gives_up_within_the_live_budget(monkeypatch, gemini_only):
    clock = [0.0]
    monkeypatch.setattr(checker.time, "monotonic", lambda: clock[0])

    async def slow_fail(system, frames, text, schema, timeout, model=""):
        clock[0] += timeout  # every attempt uses its whole timeout, then fails
        raise TimeoutError()

    monkeypatch.setattr(checker, "_gemini", slow_fail)
    res = asyncio.run(checker.parse("s", [], "t", Out, "vision", timeout=30, live=True))
    assert res.parsed is None and res.error
    assert clock[0] <= checker.LIVE_MAX_SECONDS["vision"]


def test_the_vision_helpers_always_run_as_live(monkeypatch, gemini_only):
    flags = []

    async def fake_parse(system, frames, text, schema, purpose, **kw):
        flags.append(kw.get("live"))
        return checker.Result(None, error="x")

    monkeypatch.setattr(checker, "parse", fake_parse)
    asyncio.run(vision.read_label("a"))
    asyncio.run(vision.ask("a", "q", quick=True))
    assert flags == [True, True]


# ---- parallel step checks ------------------------------------------------------------------------------------

def test_both_step_check_frames_are_judged_at_the_same_time(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test")
    done = vision.StepCheck(outcome="done", confidence=0.95, observation="ok")

    async def slow_parse(frames, prompt, schema, *_):
        await asyncio.sleep(0.3)
        return done

    monkeypatch.setattr(vision, "_parse", slow_parse)
    start = time.perf_counter()
    v = asyncio.run(vision.check_step(["a", "b"], "s", "e"))
    assert v.status == "done"
    assert time.perf_counter() - start < 0.5  # one call's time, not two


def test_one_failed_frame_still_makes_the_check_unavailable(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test")
    outs = iter([vision.StepCheck(outcome="done", confidence=0.95, observation="ok"), None])

    async def fake_parse(frames, prompt, schema, *_):
        return next(outs)

    monkeypatch.setattr(vision, "_parse", fake_parse)
    assert asyncio.run(vision.check_step(["a", "b"], "s", "e")).status == "unavailable"


# ---- reused clients ------------------------------------------------------------------------------------------

def test_api_clients_are_reused_between_calls(monkeypatch, gemini_only):
    from google import genai

    made = []

    class FakeClient:
        def __init__(self, **kw):
            made.append(kw)

    monkeypatch.setattr(genai, "Client", FakeClient)
    a, b = checker._gemini_client(), checker._gemini_client()
    assert a is b and len(made) == 1
    monkeypatch.setenv("GOOGLE_API_KEY", "other")
    assert checker._gemini_client() is not a  # a new key gets its own client
