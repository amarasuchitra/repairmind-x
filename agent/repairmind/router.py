"""Situation router: which senses and sources to use next, for THIS problem.

The mechanic has many tools (label reading, close-ups, listening, the trained detector, the manual, guides, known
fixes). A model left to itself tends to reach for the same few. This module looks at what the call knows so far
(device, symptoms, history, what has been checked) and ranks the checks most likely to move the diagnosis forward,
cheapest and fastest first. It runs in microseconds, in plain code, and its plan is handed to the mechanic after
every symptom and on "What next?".

It only suggests. Every step still goes through the gates in session.py; nothing here can allow anything.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

from .session import RepairSession


@dataclass(frozen=True)
class Check:
    tool: str
    why: str
    cost: int  # rough seconds of the user's time; lower runs first


_NOISE = re.compile(r"\b(nois|hum|buzz|grind|click|knock|rattl|squeal|squeak|whin|screech|vibrat|thump|tick|beep)", re.I)
_CODE = re.compile(r"\b(error|code|fault|blink|flash|e\d{1,3}\b|f\d{1,3}\b|[a-z]\d{2}\b)", re.I)
_VISUAL = re.compile(r"\b(crack|broke|burn|scorch|melt|corro|rust|leak|drip|bulg|swoll|loose|bent|worn|torn|missing|"
                     r"stain|frayed|chip)", re.I)
_POWER = re.compile(r"\b(won'?t (turn|switch|power|start)|no power|dead|doesn'?t (turn|start|power)|nothing happens|"
                    r"trips?|fuse)", re.I)
_HEAT = re.compile(r"\b(hot|overheat|smell|smoke|burning)", re.I)


def plan(state: RepairSession, has_manual: bool = False, has_detector: bool = False, has_sound_model: bool = False,
         has_known_fixes: bool = False, limit: int = 3) -> list[Check]:
    if state.hazard_stop or state.escalated or state.risk_level == "red":
        return []  # nothing to suggest: the gates have stopped hands-on work
    text = " ".join([state.device, *state.symptoms, *state.history_answers])
    done = {e.get("event") for e in state.log}
    tests = " ".join(t.description.lower() for t in state.tests)
    out: list[Check] = []

    if not state.device:
        out.append(Check("identify_device", "Nothing is identified yet: say what the device looks like and record it.", 5))
    elif not state.model_confirmed:
        out.append(Check("read_label", "The exact model unlocks the manual, model-specific guides and known fixes.", 10))
    if state.model_confirmed and has_known_fixes and "known_fix" not in done and state.symptoms:
        out.append(Check("check_known_fixes", "A fix worked before on this exact model: a fast lead to confirm.", 2))
    if _NOISE.search(text) and "listen" not in done:
        why = "The problem is a noise: measure it (frequency, hum, click rate) instead of guessing from words."
        if has_sound_model:
            why += " This product has a trained sound model that says normal or abnormal."
        out.append(Check("listen_to_device", why, 8))
    if _CODE.search(text):
        out.append(Check("search_manual" if has_manual else "find_repair_guide",
                         "An error code or blink pattern is the most specific clue: look up what it means for this model.", 6))
    if _VISUAL.search(text):
        out.append(Check("look_closer", "Visible damage was mentioned: get a close, sharp view and ask a precise question.", 10))
        if has_detector:
            out.append(Check("run_defect_detector", "This product has a trained detector for visible defects.", 6))
    if _POWER.search(text) and "outlet" not in tests and "socket" not in tests:
        out.append(Check("record_test", "No power: the cheapest safe test first (another socket, the plug fuse, the "
                                        "switch), before opening anything.", 15))
    if _HEAT.search(text):
        out.append(Check("look_closer", "Heat or smell: look for scorch marks, melted plastic or a swollen part, and "
                                        "keep the hazard words in mind.", 10))
    if state.diagnosis and state.diagnosis_confidence >= 0.75 and not state.steps:
        out.append(Check("search_manual" if has_manual else "find_repair_guide",
                         "The diagnosis is ready: find the sourced procedure for this exact model.", 6))
    if len(state.history_answers) < 2:
        out.append(Check("record_history_answer", "Ask what happened, when it started and what changed.", 20))

    seen: set[str] = set()
    unique = []
    for c in sorted(out, key=lambda c: c.cost):
        if c.tool not in seen:
            seen.add(c.tool)
            unique.append(c)
    return unique[:limit]


def for_model(checks: list[Check]) -> str:
    if not checks:
        return ""
    return " Suggested next checks, quickest first: " + "; ".join(f"{c.tool} ({c.why})" for c in checks)
