"""Repair-guide lookup.

Phase 1 uses iFixit's public API. iFixit content is CC BY-NC-SA: fine for this
prototype, but a commercial launch needs iFixit's paid API plan or a licence,
and their terms forbid training AI models on the content. From 1 January 2027
the API needs a key (set IFIXIT_API_KEY).
"""

from __future__ import annotations

import asyncio
import os
import re
import time
from typing import Awaitable, Callable

import httpx

IFIXIT = "https://www.ifixit.com/api/2.0"
TIMEOUT = httpx.Timeout(8.0)


def _headers() -> dict:
    h = {"User-Agent": "RepairMindX-prototype/0.1"}
    key = os.getenv("IFIXIT_API_KEY")
    if key:
        h["Authorization"] = f"api {key}"
    return h


# ---- speed: one shared connection, a short cache, and fetching likely guides ahead -------------------------------
#
# The mechanic usually searches, then opens the top result or two. Each request used to open a new connection, and
# the same guide was often fetched twice in a call. Now one client is reused, answers are kept for CACHE_SECONDS,
# and after a search the top guides are fetched in the background, so get_guide_steps is usually instant.

CACHE_SECONDS = 15 * 60
PREFETCH_TOP = 2
_client: httpx.AsyncClient | None = None
_client_loop: asyncio.AbstractEventLoop | None = None
_cache: dict[str, tuple[float, object]] = {}
_inflight: dict[str, asyncio.Task] = {}


def _http() -> httpx.AsyncClient:
    global _client, _client_loop
    loop = asyncio.get_running_loop()
    if _client is None or _client.is_closed or _client_loop is not loop:  # a client can't move between loops
        _client, _client_loop = httpx.AsyncClient(timeout=TIMEOUT, headers=_headers()), loop
        _inflight.clear()
    return _client


async def _cached(key: str, fetch: Callable[[], Awaitable[object]]):
    hit = _cache.get(key)
    if hit and time.monotonic() - hit[0] < CACHE_SECONDS:
        return hit[1]
    task = _inflight.get(key)
    if task is None:  # a prefetch already running for this key is joined, not repeated
        task = _inflight[key] = asyncio.ensure_future(fetch())
        task.add_done_callback(lambda _t, k=key: _inflight.pop(k, None))
    value = await asyncio.shield(task)
    _cache[key] = (time.monotonic(), value)
    if len(_cache) > 200:
        del _cache[min(_cache, key=lambda k: _cache[k][0])]
    return value


def prefetch_guides(results: list[dict]) -> None:
    """Start fetching the top guides of a search in the background. Errors are ignored here; the real call
    will retry and report them."""
    for r in results[:PREFETCH_TOP]:
        gid = r.get("guide_id")
        if isinstance(gid, int):
            t = asyncio.ensure_future(get_guide_steps(gid))
            t.add_done_callback(lambda t: t.exception())  # mark retrieved so a failure isn't logged as unhandled


def _clean(text: str | None, limit: int = 400) -> str:
    text = re.sub(r"<[^>]+>", "", text or "")
    text = re.sub(r"\s+", " ", text).strip()
    return text[:limit]


async def search_guides(query: str, limit: int = 5) -> list[dict]:
    return await _cached(f"search:{limit}:{query.strip().lower()}", lambda: _search(query, limit))  # type: ignore[return-value]


async def _search(query: str, limit: int) -> list[dict]:
    r = await _http().get(f"{IFIXIT}/search/{query}", params={"filter": "guide", "limit": limit})
    r.raise_for_status()
    out = []
    for item in r.json().get("results", [])[:limit]:
        out.append({
            "guide_id": item.get("guideid"),
            "title": item.get("title"),
            "device": item.get("category"),
            "difficulty": item.get("difficulty"),
            "url": item.get("url"),
            "summary": _clean(item.get("summary")),
        })
    return out


async def get_guide_steps(guide_id: int, max_steps: int = 40) -> dict:
    return await _cached(f"guide:{max_steps}:{guide_id}", lambda: _guide(guide_id, max_steps))  # type: ignore[return-value]


async def _guide(guide_id: int, max_steps: int) -> dict:
    r = await _http().get(f"{IFIXIT}/guides/{guide_id}")
    r.raise_for_status()
    g = r.json()
    steps = []
    for i, st in enumerate(g.get("steps", [])[:max_steps], start=1):
        lines = [_clean(l.get("text_rendered") or l.get("text_raw"), 300) for l in st.get("lines", [])]
        cautions = [_clean(l.get("text_rendered") or l.get("text_raw"), 300)
                    for l in st.get("lines", []) if l.get("bullet") in ("icon_caution", "icon_note", "icon_reminder")]
        steps.append({"n": i, "title": _clean(st.get("title"), 120), "lines": [l for l in lines if l],
                      "cautions": [c for c in cautions if c]})
    return {
        "guide_id": guide_id,
        "title": g.get("title"),
        "device": g.get("category"),
        "url": g.get("url"),
        "difficulty": g.get("difficulty"),
        "tools": [t.get("text") for t in g.get("tools", [])],
        "parts": [p.get("text") for p in g.get("parts", [])],
        "steps": steps,
        "license": "CC BY-NC-SA 3.0, iFixit (prototype use only)",
    }
