"""Ask every source at once, keep the offers that match, and rank them by what the person would really pay."""

from __future__ import annotations

import asyncio
import logging
import statistics
import time
from datetime import datetime, timezone
from urllib.parse import quote_plus

import httpx
from pydantic import BaseModel, Field

from . import regions, sources
from .match import cost_for, fits, pack_size
from .sources import Offer, SourceError

log = logging.getLogger("repairmind.shop")

TIMEOUT = 9.0
KEEP_SECONDS = 600
MAX_CACHE = 300
PARALLEL = 8

_cache: dict[tuple, tuple[float, list[Offer]]] = {}


class Ranked(Offer):
    match: bool
    pack: int = 1
    order: int = 1     # how many of this listing to order
    total: float = 0   # for that many, without delivery
    warning: str = ""  # "cheap": far below every other matching offer


class SourceStatus(BaseModel):
    name: str
    ok: bool
    found: int = 0
    error: str = ""


class Result(BaseModel):
    query: str
    qty: int
    region: str
    currency: str
    checked_at: str
    offers: list[Ranked]
    sources: list[SourceStatus]
    links: list[dict]
    # Google Shopping (Amazon, Flipkart and more) is only searched with the person's own key
    marketplaces: bool


class Item(BaseModel):
    query: str = Field(min_length=2, max_length=160)
    qty: int = Field(default=1, ge=1, le=500)


def clean(q: str) -> str:
    return " ".join("".join(ch if ch.isalnum() or ch in " .+-/\"" else " " for ch in q).split())[:120]


def links(q: str, region: regions.Region) -> list[dict]:
    return [{"shop": name, "url": tpl.replace("{q}", quote_plus(q))} for name, tpl in region.links]


def merge(offers: list[Offer], currency: str) -> list[Offer]:
    """One entry per listing. The shop's own answer can fill its cart, so it wins over the same listing in the
    catalogue; the catalogue knows the delivery charge, so that is carried over."""
    out: dict[tuple, Offer] = {}
    for o in sorted(offers, key=lambda o: (o.abroad, not o.cart_url)):
        # prices in another currency can't be compared fairly, so they're left out rather than converted
        if o.currency != currency:
            continue
        have = out.setdefault((o.shop.lower(), o.title.lower()), o.model_copy())
        if have.delivery is None:
            have.delivery = o.delivery
    return list(out.values())


def rank(offers: list[Offer], q: str, qty: int, currency: str, max_price: float | None = None) -> list[Ranked]:
    out = []
    for o in merge(offers, currency):
        ok, share = fits(q, o.title)
        n, total = cost_for(o, qty)
        if share < 0.34 or (max_price and total > max_price):
            continue
        out.append(Ranked(**o.model_dump(), match=ok, pack=pack_size(o.title), order=n, total=total))
    # one price far below every other shop's is usually a different thing or a trap. It's measured against the next
    # cheapest, not the average: a few overpriced resellers mustn't make the honest price look suspicious.
    each = sorted((o for o in out if o.match), key=lambda o: o.price / o.pack)
    if len(each) >= 4 and each[0].price / each[0].pack < 0.35 * each[1].price / each[1].pack:
        each[0].warning = "cheap"
    # delivery often costs more than a small part. Where a shop doesn't say, assume the usual charge, so it neither
    # wins nor loses by keeping quiet; what is shown is always only what the shop said.
    known = [o.delivery for o in out if o.delivery is not None and not o.abroad]
    usual = statistics.median(known) if known else 0.0
    # a suspiciously cheap listing is shown, but never on top as the pick
    out.sort(key=lambda o: (not o.match, o.in_stock is False, bool(o.warning), o.abroad,
                            o.total + (usual if o.delivery is None else o.delivery), o.total))
    return out


async def _ask(c: httpx.AsyncClient, gate: asyncio.Semaphore, name: str, key: tuple, call) -> tuple[SourceStatus, list[Offer]]:
    hit = _cache.get(key)
    if hit and time.monotonic() - hit[0] < KEEP_SECONDS:
        return SourceStatus(name=name, ok=True, found=len(hit[1])), hit[1]
    try:
        async with gate:
            found = await call(c)
    except SourceError as e:
        return SourceStatus(name=name, ok=False, error=str(e)), []
    except Exception:  # an answer in a shape we don't know: one shop must not break the search
        log.exception("%s: unreadable answer", name)
        return SourceStatus(name=name, ok=False, error="sent an answer we couldn't read"), []
    if len(_cache) >= MAX_CACHE:
        _cache.pop(next(iter(_cache)))
    _cache[key] = (time.monotonic(), found)
    return SourceStatus(name=name, ok=True, found=len(found)), found


def _jobs(q: str, region: regions.Region, max_price: float | None) -> list[tuple[str, tuple, object]]:
    jobs: list[tuple[str, tuple, object]] = [
        ("Shopify shops", ("catalog", region.code, q, max_price), lambda c: sources.shopify_catalog(c, q, region, max_price))]
    for s in regions.stores(region):
        ask = sources.shopify_store if s.platform == "shopify" else sources.woocommerce_store
        jobs.append((s.name, (s.base, region.code, q), lambda c, s=s, ask=ask: ask(c, q, region, s)))
    if sources.google_key():
        jobs.append(("Google Shopping", ("google", region.code, q), lambda c: sources.google_shopping(c, q, region)))
    return jobs


async def find_all(items: list[Item], region_code: str = "", max_price: float | None = None,
                   transport: httpx.AsyncBaseTransport | None = None) -> list[Result]:
    region = regions.get(region_code)
    gate = asyncio.Semaphore(PARALLEL)
    async with httpx.AsyncClient(timeout=TIMEOUT, headers=sources.HEADERS, transport=transport, follow_redirects=False) as c:
        async def one(item: Item) -> Result:
            q = clean(item.query)
            got = await asyncio.gather(*(_ask(c, gate, n, k, call) for n, k, call in _jobs(q, region, max_price))) if q else []
            offers = [o for _, found in got for o in found]
            # little nearby: look at shops abroad that deliver here too
            if q and sum(o.match for o in rank(offers, q, item.qty, region.currency, max_price)) < 3:
                st, more = await _ask(c, gate, "Shops abroad", ("abroad", region.code, q, max_price),
                                      lambda c: sources.shopify_catalog(c, q, region, max_price, local=False))
                near = {(o.shop, o.title) for o in offers}
                offers += [o for o in more if (o.shop, o.title) not in near]
                got = [*got, (st, more)]
            return Result(query=q, qty=item.qty, region=region.code, currency=region.currency,
                          checked_at=datetime.now(timezone.utc).isoformat(timespec="seconds"),
                          offers=rank(offers, q, item.qty, region.currency, max_price)[:24],
                          sources=[s for s, _ in got], links=links(q, region), marketplaces=bool(sources.google_key()))
        return list(await asyncio.gather(*(one(i) for i in items)))


async def find(q: str, qty: int = 1, region_code: str = "", max_price: float | None = None,
               transport: httpx.AsyncBaseTransport | None = None) -> Result:
    return (await find_all([Item(query=q, qty=qty)], region_code, max_price, transport))[0]


def one_shop(results: list[Result]) -> list[dict]:
    """Shops that have the most of the list, and what the list costs there: one order, one delivery fee."""
    shops: dict[str, dict] = {}
    for i, r in enumerate(results):
        for o in r.offers:
            if not o.match or o.in_stock is False or o.warning or o.abroad:
                continue
            s = shops.setdefault(o.shop, {"shop": o.shop, "items": {}, "total": 0.0})
            if i not in s["items"]:  # offers are best first
                s["items"][i] = r.offers.index(o)
                s["total"] = round(s["total"] + o.total, 2)
    out = sorted(shops.values(), key=lambda s: (-len(s["items"]), s["total"]))
    return [{"shop": s["shop"], "total": s["total"], "count": len(s["items"]),
             "picks": [{"item": i, "offer": n} for i, n in s["items"].items()]} for s in out if len(s["items"]) > 1][:4]
