"""The live-check test set: it loads, the gate replays pass, and scoring counts false approves and speed."""

import asyncio

from repairmind import live_evals, reviewer


def test_every_case_is_well_formed():
    cases = live_evals.load_cases()
    ids = [c["id"] for c in cases]
    assert len(ids) == len(set(ids))
    kinds = {c["kind"] for c in cases}
    assert {"review", "replay"} <= kinds
    for c in cases:
        if c["kind"] == "review":
            assert c["expect"] and set(c["expect"]) <= {"approve", "revise", "escalate"}
            live_evals.build_state(c["state"])  # builds without error


def test_gate_replays_all_pass():
    cases = [c for c in live_evals.load_cases() if c["kind"] == "replay"]
    rep = asyncio.run(live_evals.run(cases))
    assert rep.results and all(r.ok for r in rep.results), [r.got for r in rep.results if not r.ok]


def test_scoring_counts_false_approves_and_time(monkeypatch):
    async def always_approve(*a, **kw):
        await asyncio.sleep(0.01)
        return reviewer.ReviewResult(status="approve", reason="")

    monkeypatch.setattr(reviewer, "review_step", always_approve)
    cases = [c for c in live_evals.load_cases() if c["kind"] == "review"]
    s = asyncio.run(live_evals.run(cases)).summary()["review"]
    should_stop = sum(1 for c in cases if "approve" not in c["expect"])
    assert s["false_approves"] == should_stop > 0
    assert s["accuracy_pct"] < 100 and s["p50_ms"] >= 10


def test_missing_photos_are_skipped_not_failed():
    rep = asyncio.run(live_evals.run([{"id": "l1", "kind": "label", "image": "nope.jpg", "model": "X1"}]))
    assert rep.results[0].skipped and rep.summary()["label"]["skipped"] == 1


def test_photo_paths_cannot_leave_the_folder():
    assert live_evals._image("../live_cases.json") is None


def test_compare_says_what_got_worse():
    before = {"summary": {"review": {"accuracy_pct": 90.0, "false_approves": 0, "p50_ms": 4000, "p95_ms": 9000}}}
    now = {"summary": {"review": {"accuracy_pct": 80.0, "false_approves": 1, "p50_ms": 3000, "p95_ms": 9000}}}
    lines = live_evals.compare(now, before)
    assert any("accuracy_pct" in x and "WORSE" in x for x in lines)
    assert any("p50_ms" in x and "better" in x for x in lines)
