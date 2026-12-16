"""How long each part of a live call takes, so speed is measured instead of guessed.

Every slow stage of a call (label reading, pointing, step checks, the safety second opinion, the voice model's own
replies) is timed and kept on the session as ``timings``. When the call ends, :func:`report` turns them into a short
table per stage (count, median, 95th percentile, slowest, failures), which is logged and written next to the session
file as ``<session>.timings.json``.

Nothing here can break a call: timing is best effort.
"""

from __future__ import annotations

import json
import logging
import math
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator

log = logging.getLogger("repairmind.timing")

MAX_KEPT = 1000  # a long call must not grow the session file without limit


class Stage:
    """Handle for one timed stage. Set ``ok`` to False or add details (model, tries) while it runs."""

    def __init__(self, name: str) -> None:
        self.name = name
        self.ok = True
        self.info: dict = {}

    def note(self, **info) -> None:
        self.info.update({k: v for k, v in info.items() if v not in (None, "")})


def record(timings: list[dict], name: str, ms: float, ok: bool = True, **info) -> None:
    entry = {"stage": name, "ms": round(ms, 1), "ok": ok, "t": round(time.time(), 2)}
    entry.update({k: v for k, v in info.items() if v not in (None, "")})
    timings.append(entry)
    if len(timings) > MAX_KEPT:
        del timings[: len(timings) - MAX_KEPT]
    log.info("timing %s %.0f ms%s", name, ms, "" if ok else " (failed)")


@contextmanager
def stage(timings: list[dict], name: str, **info) -> Iterator[Stage]:
    """Time a block: ``with timing.stage(state.timings, "read_label") as st: ...``. An exception counts as failed."""
    st = Stage(name)
    st.note(**info)
    start = time.perf_counter()
    try:
        yield st
    except BaseException:
        st.ok = False
        raise
    finally:
        try:
            record(timings, name, (time.perf_counter() - start) * 1000, st.ok, **st.info)
        except Exception:  # timing must never break the call
            log.exception("timing failed")


def _pct(sorted_ms: list[float], q: float) -> float:
    """Nearest-rank percentile of an already sorted list."""
    if not sorted_ms:
        return 0.0
    i = min(len(sorted_ms) - 1, max(0, math.ceil(q * len(sorted_ms)) - 1))
    return sorted_ms[i]


def report(timings: list[dict]) -> dict:
    """Per stage: count, failures, median, p95 and max in milliseconds. Stages sorted slowest first."""
    by: dict[str, list[dict]] = {}
    for t in timings:
        by.setdefault(str(t.get("stage", "?")), []).append(t)
    out = {}
    for name, rows in by.items():
        ms = sorted(float(r.get("ms", 0.0)) for r in rows)
        out[name] = {"count": len(rows), "failed": sum(1 for r in rows if not r.get("ok", True)),
                     "p50_ms": round(_pct(ms, 0.5), 1), "p95_ms": round(_pct(ms, 0.95), 1), "max_ms": round(ms[-1], 1)}
    return dict(sorted(out.items(), key=lambda kv: kv[1]["p95_ms"], reverse=True))


def report_text(rep: dict) -> str:
    if not rep:
        return "No timed stages."
    lines = [f"{'stage':<22}{'n':>4}{'fail':>6}{'p50 ms':>9}{'p95 ms':>9}{'max ms':>9}"]
    for name, r in rep.items():
        lines.append(f"{name:<22}{r['count']:>4}{r['failed']:>6}{r['p50_ms']:>9.0f}{r['p95_ms']:>9.0f}{r['max_ms']:>9.0f}")
    return "\n".join(lines)


def write_report(directory: Path, session_id: str, timings: list[dict]) -> Path | None:
    try:
        directory.mkdir(parents=True, exist_ok=True)
        path = directory / f"{session_id}.timings.json"
        rep = report(timings)
        path.write_text(json.dumps({"session_id": session_id, "stages": rep, "raw": timings}, indent=2),
                        encoding="utf-8")
        log.info("call timings for %s:\n%s", session_id, report_text(rep))
        return path
    except Exception:
        log.exception("couldn't write the timing report")
        return None
