"""HTTP endpoints for laptop access. They answer only to RepairMind's own page, open on this same computer.

The app is served on the home network so a phone can use it, and the web server passes phone requests on from this
computer's own address. So the address alone proves nothing: every hop in X-Forwarded-For (added by web/vite.config.ts)
must be this computer too, and the page's own address (Origin, which other websites can't fake) must be a local one.
"""

from __future__ import annotations

import ipaddress
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from ..agent import SESSIONS_DIR
from . import github
from .actions import Ask, Desk
from .projects import LaptopError

desk = Desk(SESSIONS_DIR)


def is_here(host: str) -> bool:
    if host == "localhost":
        return True
    try:
        ip = ipaddress.ip_address(host.strip().strip("[]"))
    except ValueError:
        return False
    return bool((getattr(ip, "ipv4_mapped", None) or ip).is_loopback)


def same_computer(request: Request) -> None:
    hops = [h for v in request.headers.getlist("x-forwarded-for") for h in v.split(",")]
    try:
        origin = urlsplit(request.headers.get("origin", "")).hostname or ""
    except ValueError:
        origin = ""
    if not (request.client and is_here(request.client.host) and all(is_here(h.strip()) for h in hops) and is_here(origin)
            and "forwarded" not in request.headers):
        raise HTTPException(403, "Laptop access works only in the browser on the laptop itself, at http://localhost:5173.")


router = APIRouter(prefix="/api/laptop", dependencies=[Depends(same_computer)])
links = APIRouter(prefix="/api/github")


class Switch(BaseModel):
    on: bool


class Do(BaseModel):
    action: str = Field(max_length=40)
    args: dict[str, str] = Field(default_factory=dict, max_length=16)


class Answer(BaseModel):
    id: str = Field(max_length=64)
    ok: bool


class Link(BaseModel):
    url: str = Field(max_length=500)
    path: str = Field(default="", max_length=400)


# Plain (not async) functions: FastAPI runs them in a thread, so a slow Git doesn't hold up anything else.
@router.post("/status")
def status() -> dict:
    return {"allowed": desk.allowed(), "on": desk.on()}


@router.post("/switch")
def switch(req: Switch) -> dict:
    return {"allowed": desk.allowed(), "on": desk.switch(req.on)}


@router.post("/do")
def do(req: Do) -> dict:
    if not desk.on():
        return {"off": True, "text": "Laptop access is off." if desk.allowed() else "Laptop access is switched off in agent/.env (RMX_LAPTOP=0)."}
    try:
        out = desk.do(req.action, {k: v[:1200] for k, v in req.args.items()})
    except LaptopError as e:
        return {"text": str(e)}
    if isinstance(out, Ask):
        return {"text": f"Waiting for the person to tap \"{out.button}\" on the card: {out.title}. It has NOT happened yet.",
                "ask": {"id": out.id, "title": out.title, "lines": out.lines, "button": out.button}}
    return {"text": out}


@router.post("/answer")
def answer(req: Answer) -> dict:
    try:
        return {"ok": True, "text": desk.answer(req.id, req.ok)}
    except LaptopError as e:
        return {"ok": False, "text": str(e)}


@links.post("/read")
async def read_link(req: Link) -> dict:
    """A public GitHub link. Touches nothing on this computer, so it works from the phone too."""
    try:
        return {"text": await github.read(req.url, req.path)}
    except LaptopError as e:
        return {"text": str(e)}
