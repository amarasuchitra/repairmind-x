"""HTTP endpoints for tasks and reminders, and the clock that rings them while this server runs."""

from __future__ import annotations

import asyncio
import contextlib
import logging
import time

from fastapi import APIRouter, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel, Field

from . import popup, store

log = logging.getLogger("repairmind.reminders")
LOOK_EVERY_S = 5


def announce(due: list[store.Reminder], now: float) -> None:
    if len(due) > 3:  # after a long time off, one pop-up instead of a pile
        popup.show(f"{len(due)} reminders are waiting", "; ".join(r.text for r in due))
        return
    for r in due:
        late = now - (r.due or now) > 120
        popup.show(r.text, " · ".join(x for x in (r.about, f"Was due {store.when_text(r.due or now)}" if late else "RepairMind reminder") if x))


async def clock() -> None:
    while True:
        try:
            now = time.time()
            due = await asyncio.to_thread(store.ring, now)
            if due:
                await asyncio.to_thread(announce, due, now)
        except Exception:
            log.exception("couldn't ring the reminders")  # and try again
        await asyncio.sleep(LOOK_EVERY_S)


@contextlib.asynccontextmanager
async def lifespan(_app):
    task = asyncio.create_task(clock())
    try:
        yield
    finally:
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await task


router = APIRouter(prefix="/api/reminders", lifespan=lifespan)


class DoRequest(BaseModel):
    action: str = Field(max_length=20)
    args: dict[str, str] = Field(default_factory=dict, max_length=16)


def everything() -> dict:
    now = time.time()
    return {"now": now, "popups": popup.available() and not popup.problem, "popup_problem": popup.problem,
            "items": [{**r.model_dump(include={"id", "text", "about", "repeat", "every", "done", "seen"}), "due": r.due}
                      for r in store.load_all(now)]}


@router.get("")
def list_all() -> dict:
    return everything()


@router.post("/do")
def do(req: DoRequest) -> dict:
    """One action from the panel or the assistant. A mistake comes back as words, for the assistant to put right."""
    try:
        text, ok = store.act(req.action, req.args), True
    except store.ReminderError as e:
        text, ok = str(e), False
    return {"ok": ok, "text": text, **everything()}


@router.post("/test-popup")
def test_popup() -> dict:
    popup.show("Reminders work on this computer", "This is how a RepairMind reminder will look.")
    return everything()


@router.get("/{rid}.ics")
def calendar_file(rid: str) -> Response:
    r = next((x for x in store.load_all() if x.id == rid), None)
    if r is None or not r.due:
        raise HTTPException(404, "There is no reminder with a time here.")
    return Response(store.ics(r), media_type="text/calendar; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="repairmind-{r.id}.ics"'})
