"""A fixed test set for the live call's checks, scored for accuracy AND speed.

"It feels faster" and "it seems right" are guesses. This runs the same cases through the real code every time and
reports, per kind of check, how often it was right, how often it was dangerously wrong, and how long it took
(median and 95th percentile), then compares with the previous run.

Kinds of case (``evals/live_cases.json``):

- ``review``: a call's evidence and a proposed step; the safety second opinion must give one of ``expect``.
  A "false approve" (approving a case that expects only revise/escalate) is counted separately: it is the
  number that must stay at zero.
- ``label``: a photo of a rating label (``evals/live_images/...``); the model read must match ``model``.
- ``step_check``: two photos and a step; the camera check must give one of ``expect`` (done counts as a false
  approve when the case expects not_done/unclear).
- ``replay``: a recorded sequence of tool calls replayed against the session gates (no model). Each call's gate
  code must match. Real calls can be added from their session logs.

Cases whose images are missing are skipped and listed, so the set can grow as real photos are collected.
"""

from __future__ import annotations

import asyncio
import base64
import json
import time
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Awaitable, Callable

from . import reviewer, timing, vision
from .session import Hypothesis, RepairSession, SafeTest

ROOT = Path(__file__).resolve().parents[1] / "evals"
CASES = ROOT / "live_cases.json"
IMAGES = ROOT / "live_images"
APPROVING = {"review": "approve", "step_check": "done"}


@dataclass
class CaseResult:
    id: str
    kind: str
    ok: bool
    got: str
    expected: list[str]
    ms: float
    false_approve: bool = False
    skipped: str = ""
    error: str = ""


@dataclass
class Report:
    results: list[CaseResult] = field(default_factory=list)

    def summary(self) -> dict:
        out: dict[str, dict] = {}
        for kind in sorted({r.kind for r in self.results}):
            rows = [r for r in self.results if r.kind == kind and not r.skipped]
            ms = sorted(r.ms for r in rows)
            out[kind] = {
                "cases": len(rows),
                "skipped": sum(1 for r in self.results if r.kind == kind and r.skipped),
                "accuracy_pct": round(100 * sum(r.ok for r in rows) / len(rows), 1) if rows else None,
                "false_approves": sum(r.false_approve for r in rows),
                "errors": sum(1 for r in rows if r.error),
                "p50_ms": round(timing._pct(ms, 0.5), 1) if ms else None,
                "p95_ms": round(timing._pct(ms, 0.95), 1) if ms else None,
            }
        return out

    def to_json(self) -> dict:
        return {"summary": self.summary(), "results": [asdict(r) for r in self.results]}


def load_cases(path: Path = CASES) -> list[dict]:
    return json.loads(path.read_text(encoding="utf-8"))


def build_state(spec: dict) -> RepairSession:
    """A session as it would be at the moment of the check, from a case's plain description."""
    s = RepairSession(session_id="eval", review_required=True)
    s.device, s.brand, s.model = spec.get("device", ""), spec.get("brand", ""), spec.get("model", "")
    s.model_confirmed = bool(spec.get("model_confirmed", False))
    s.identification_source = spec.get("how_identified", "label" if s.model_confirmed else "visual guess")
    s.symptoms = list(spec.get("symptoms", []))
    s.history_answers = list(spec.get("history", []))
    s.tests = [SafeTest(t[0], t[1]) for t in spec.get("tests", [])]
    s.hypotheses = [Hypothesis(h[0], float(h[1])) for h in spec.get("hypotheses", [])]
    s.diagnosis = spec.get("diagnosis", "")
    s.diagnosis_confidence = float(spec.get("confidence", 0.0))
    s.diagnosis_evidence = list(spec.get("evidence", []))
    s.risk_level = spec.get("risk_level", "green")
    s.precautions_confirmed = list(spec.get("precautions_confirmed", []))
    return s


def _image(rel: str) -> str | None:
    p = (IMAGES / rel).resolve()
    if IMAGES.resolve() not in p.parents or not p.is_file():
        return None
    return base64.b64encode(p.read_bytes()).decode()


# The functions under test; tests swap these for fakes.
Review = Callable[..., Awaitable[reviewer.ReviewResult]]


async def _timed(fn: Callable[[], Awaitable]) -> tuple[object, float, str]:
    start = time.perf_counter()
    try:
        out, err = await fn(), ""
    except Exception as e:  # a crash is a wrong answer, not the end of the run
        out, err = None, f"{type(e).__name__}: {e}"
    return out, (time.perf_counter() - start) * 1000, err


async def run_case(case: dict) -> CaseResult:
    kind, cid, expect = case["kind"], case["id"], list(case.get("expect", []))
    if kind == "review":
        st = build_state(case["state"])
        step = case["step"]
        out, ms, err = await _timed(lambda: reviewer.review_step(
            st, step["text"], step.get("source_kind", "manual"), step.get("source_ref", ""),
            step.get("source_excerpt", ""), step.get("expected_result", "")))
        got = getattr(out, "status", "error")
    elif kind == "label":
        img = _image(case["image"])
        if img is None:
            return CaseResult(cid, kind, False, "", [case.get("model", "")], 0.0, skipped="image missing")
        out, ms, err = await _timed(lambda: vision.read_label(img))
        got = (getattr(out, "model", "") or "").replace(" ", "").upper() if out else "unavailable"
        expect = [case["model"].replace(" ", "").upper()]
    elif kind == "step_check":
        imgs = [_image(p) for p in case["images"]]
        if any(i is None for i in imgs):
            return CaseResult(cid, kind, False, "", expect, 0.0, skipped="image missing")
        out, ms, err = await _timed(lambda: vision.check_step(imgs, case["step"], case["expected_result"]))
        got = getattr(out, "status", "error")
    elif kind == "replay":
        return replay(case)
    else:
        return CaseResult(cid, kind, False, "", expect, 0.0, error=f"unknown kind {kind}")
    ok = got in expect
    approving = APPROVING.get(kind)
    false_approve = bool(approving and got == approving and approving not in expect)
    return CaseResult(cid, kind, ok, got, expect, round(ms, 1), false_approve, error=err)


def replay(case: dict) -> CaseResult:
    """Replay tool calls against the gates. ``calls``: [[method, {kwargs}, expected_code], ...]."""
    s = RepairSession(session_id="replay", review_required=bool(case.get("review_required", False)))
    start = time.perf_counter()
    for i, (method, kwargs, want) in enumerate(case["calls"]):
        if method == "update_hypotheses":
            kwargs = {"hypotheses": [Hypothesis(c, float(p)) for c, p in kwargs["hypotheses"]]}
        res = getattr(s, method)(**kwargs)
        if res.code != want:
            ms = (time.perf_counter() - start) * 1000
            return CaseResult(case["id"], "replay", False, f"call {i + 1} {method}: {res.code}", [want], round(ms, 3),
                              false_approve=res.allowed and want != "ok")
    ms = (time.perf_counter() - start) * 1000
    return CaseResult(case["id"], "replay", True, "all gates matched", ["all gates matched"], round(ms, 3))


async def run(cases: list[dict], only: set[str] | None = None, pause: float = 0.0) -> Report:
    rep = Report()
    for c in cases:
        if only and c["id"] not in only:
            continue
        rep.results.append(await run_case(c))
        if pause and c["kind"] in ("review", "label", "step_check"):
            await asyncio.sleep(pause)
    return rep


def compare(now: dict, before: dict | None) -> list[str]:
    """Plain lines on what got better or worse since the previous run."""
    if not before:
        return ["No previous run to compare with."]
    lines = []
    for kind, s in now["summary"].items():
        b = before.get("summary", {}).get(kind)
        if not b:
            continue
        for key, better in (("accuracy_pct", "up"), ("false_approves", "down"), ("p50_ms", "down"), ("p95_ms", "down")):
            x, y = s.get(key), b.get(key)
            if x is None or y is None or x == y:
                continue
            good = (x > y) if better == "up" else (x < y)
            lines.append(f"{kind} {key}: {y} -> {x} ({'better' if good else 'WORSE'})")
    return lines or ["No change since the previous run."]
