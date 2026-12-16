"""Work that runs in the background so the call keeps moving: second opinions and guide prefetch."""

import asyncio

import pytest

from repairmind import agent, reviewer, sources
from repairmind.session import Hypothesis, RepairSession


def bike() -> RepairSession:
    s = RepairSession(session_id="bg", review_required=True)
    s.identify_device("bicycle", "Trek", "FX 2", model_confirmed=True, source="label")
    s.record_history_answer("What happened?", "Chain came off while shifting")
    s.record_history_answer("Noises?", "Clicking")
    s.record_test("Spun pedals", "No drive")
    s.update_hypotheses([Hypothesis("Chain derailed", 0.9), Hypothesis("Bent hanger", 0.3)])
    s.set_diagnosis("Chain derailed", 0.9, ["chain off ring"])
    return s


class FakeSession:
    def __init__(self):
        self.replies = []

    def generate_reply(self, instructions=""):
        self.replies.append(instructions)


@pytest.fixture
def mech(monkeypatch, tmp_path):
    monkeypatch.setattr(agent, "SESSIONS_DIR", tmp_path)
    m = agent.Mechanic(object(), bike(), None)

    async def no_publish(*_a):
        return None

    m.publish = no_publish
    fake = FakeSession()
    monkeypatch.setattr(agent.Mechanic, "session", property(lambda self: fake))
    return m, fake


def slow_review(monkeypatch, seconds, status="approve"):
    calls = []

    async def fake(state, text, *a, **kw):
        calls.append(text)
        await asyncio.sleep(seconds)
        return reviewer.ReviewResult(status=status, reason="ok")

    monkeypatch.setattr(reviewer, "review_step", fake)
    return calls


STEP = ("Lift the chain back onto the small front ring", "manual", "p.12", "chain on the ring")


def test_a_fast_review_answers_inline(monkeypatch, mech):
    m, fake = mech
    slow_review(monkeypatch, 0.01)
    out = asyncio.run(m.propose_step(None, *STEP))
    assert out.startswith("ALLOWED") and fake.replies == []


def test_a_slow_review_lets_the_call_carry_on_and_reports_back(monkeypatch, mech):
    m, fake = mech
    monkeypatch.setattr(agent, "REVIEW_INLINE_WAIT", 0.05)
    calls = slow_review(monkeypatch, 0.3)

    async def run():
        first = await m.propose_step(None, *STEP)
        again = await m.propose_step(None, *STEP)  # asked again too early: joins the same review
        await asyncio.sleep(0.4)
        last = await m.propose_step(None, *STEP)
        return first, again, last

    first, again, last = asyncio.run(run())
    assert first.startswith("PENDING") and again.startswith("PENDING")
    assert len(calls) == 1  # one review, not two
    assert len(fake.replies) == 1 and "is back (approve)" in fake.replies[0]
    assert last.startswith("ALLOWED")


def test_a_pending_review_never_lets_the_step_through(monkeypatch, mech):
    m, _ = mech
    monkeypatch.setattr(agent, "REVIEW_INLINE_WAIT", 0.01)
    slow_review(monkeypatch, 0.2, status="revise")

    async def run():
        await m.propose_step(None, *STEP)
        await asyncio.sleep(0.3)
        return await m.propose_step(None, *STEP)

    assert "BLOCKED" in asyncio.run(run())  # revise means blocked, and the next try reviews again


def test_no_report_back_during_a_hazard_stop(monkeypatch, mech):
    m, fake = mech
    monkeypatch.setattr(agent, "REVIEW_INLINE_WAIT", 0.01)
    slow_review(monkeypatch, 0.1)

    async def run():
        await m.propose_step(None, *STEP)
        m.state.hazard("smoke")
        await asyncio.sleep(0.2)

    asyncio.run(run())
    assert fake.replies == []


def test_a_crashed_review_fails_closed(monkeypatch, mech):
    m, _ = mech

    async def boom(*a, **kw):
        raise RuntimeError("x")

    monkeypatch.setattr(reviewer, "review_step", boom)
    out = asyncio.run(m.propose_step(None, *STEP))
    assert "BLOCKED" in out and "unavailable" in out


# ---- guides ---------------------------------------------------------------------------------------------------

def test_guides_are_cached_and_prefetched(monkeypatch):
    sources._cache.clear()
    fetched = []

    async def fake_guide(gid, max_steps):
        fetched.append(gid)
        await asyncio.sleep(0.05)
        return {"guide_id": gid}

    monkeypatch.setattr(sources, "_guide", fake_guide)

    async def run():
        sources.prefetch_guides([{"guide_id": 1}, {"guide_id": 2}, {"guide_id": 3}])
        a = await sources.get_guide_steps(1)  # joins the prefetch already running
        b = await sources.get_guide_steps(1)  # from the cache
        await asyncio.sleep(0.1)
        return a, b

    a, b = asyncio.run(run())
    assert a == b == {"guide_id": 1}
    assert sorted(fetched) == [1, 2]  # top two only, each fetched once


def test_a_failed_fetch_is_not_cached(monkeypatch):
    sources._cache.clear()
    tries = []

    async def flaky(gid, max_steps):
        tries.append(gid)
        if len(tries) == 1:
            raise RuntimeError("network")
        return {"guide_id": gid}

    monkeypatch.setattr(sources, "_guide", flaky)

    async def run():
        with pytest.raises(RuntimeError):
            await sources.get_guide_steps(9)
        return await sources.get_guide_steps(9)

    assert asyncio.run(run()) == {"guide_id": 9}
