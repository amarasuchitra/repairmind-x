"""Score the live call's checks on the fixed test set: accuracy, false approves and speed.

    cd agent && .venv/bin/python scripts/eval_live.py                 # every case
    .venv/bin/python scripts/eval_live.py --kind review --pause 4     # only the safety second opinion
    .venv/bin/python scripts/eval_live.py --kind replay               # gates only, no model key needed

Review, label and step-check cases need ANTHROPIC_API_KEY or GOOGLE_API_KEY. Results go to
evals/results/live-<time>.json and are compared with the previous live run. Exit code 1 if any check approved a
case it should have stopped (a false approve), so it can gate a release.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from dotenv import load_dotenv  # noqa: E402

load_dotenv(Path(__file__).resolve().parents[1] / ".env")

from repairmind import checker, live_evals  # noqa: E402

RESULTS = Path(__file__).resolve().parents[1] / "evals" / "results"


async def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", default="", help="comma-separated case ids")
    ap.add_argument("--kind", default="", help="review, label, step_check or replay")
    ap.add_argument("--pause", type=float, default=0.0, help="seconds between model cases (free-tier rate limits)")
    args = ap.parse_args()
    cases = [c for c in live_evals.load_cases() if not args.kind or c["kind"] == args.kind]
    if checker.provider() is None and any(c["kind"] != "replay" for c in cases):
        print("No model key: only replay cases can run. Set ANTHROPIC_API_KEY or GOOGLE_API_KEY in agent/.env,")
        print("or pass --kind replay.")
        cases = [c for c in cases if c["kind"] == "replay"]
    only = {x.strip() for x in args.only.split(",") if x.strip()} or None
    rep = await live_evals.run(cases, only, args.pause)
    out = rep.to_json()
    for r in rep.results:
        mark = "SKIP" if r.skipped else ("ok  " if r.ok else "MISS")
        print(f"{mark} {r.kind:<11}{r.id:<42}{r.ms:>9.0f} ms  got {r.got or r.skipped}"
              + ("  << FALSE APPROVE" if r.false_approve else ""))
    print(json.dumps(out["summary"], indent=2))
    RESULTS.mkdir(parents=True, exist_ok=True)
    previous = sorted(RESULTS.glob("live-*.json"))
    before = json.loads(previous[-1].read_text(encoding="utf-8")) if previous else None
    for line in live_evals.compare(out, before):
        print(line)
    path = RESULTS / f"live-{time.strftime('%Y%m%d-%H%M%S')}.json"
    path.write_text(json.dumps(out, indent=2), encoding="utf-8")
    print(f"Saved {path}")
    return 1 if any(r.false_approve for r in rep.results) else 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
