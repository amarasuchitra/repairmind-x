"""Part finder: the exact part to buy, ready while the call goes on.

It builds shop searches for the exact brand, model and part number, which the app shows as links straight away, and
then adds live offers from the product search (see shop/). Prices only ever come from there. The links can be
changed with RMX_PART_SHOPS ("Name|https://shop.example/search?q={q},Other|..."), e.g. for local stores.
"""

from __future__ import annotations

import os
import re
from urllib.parse import quote_plus, urlparse

from .shop import regions
from .shop.search import Result

MAX_OFFERS = 3


def default_shops() -> list[tuple[str, str]]:
    return list(regions.get().links)


def shops() -> list[tuple[str, str]]:
    raw = os.getenv("RMX_PART_SHOPS", "").strip()
    if not raw:
        return default_shops()
    out = []
    for item in raw.split(","):
        name, _, tpl = item.partition("|")
        url = urlparse(tpl.strip())
        if name.strip() and url.scheme == "https" and url.netloc and "{q}" in tpl:
            out.append((name.strip()[:30], tpl.strip()))
    return out or default_shops()


def _clean(s: str, n: int) -> str:
    return " ".join(re.sub(r"[^\w\s./+-]", " ", s or "").split())[:n]


def query(brand: str, model: str, part: str, number: str = "") -> str:
    # a manufacturer part number is the most precise search on its own; otherwise brand + model + part
    num = _clean(number, 40)
    if num:
        return " ".join(x for x in (_clean(brand, 40), num, _clean(part, 60)) if x)
    return " ".join(x for x in (_clean(brand, 40), _clean(model, 40), _clean(part, 60)) if x)


def find(brand: str, model: str, part: str, number: str = "") -> dict:
    q = query(brand, model, part, number)
    return {"part": _clean(part, 60), "number": _clean(number, 40), "query": q,
            "links": [{"shop": name, "url": tpl.replace("{q}", quote_plus(q))} for name, tpl in shops()]}


def add_offers(found: dict, result: Result) -> dict:
    """The part search with its best live offers: only clear matches, because a wrong spare is money wasted."""
    good = [o for o in result.offers if o.match and o.in_stock is not False and not o.warning and not o.abroad][:MAX_OFFERS]
    return {**found, "checked_at": result.checked_at,
            "offers": [{"title": o.title, "shop": o.shop, "price": o.price, "currency": o.currency, "url": o.url,
                        "in_stock": o.in_stock, "delivery": o.delivery} for o in good]}


def for_model(found: dict, model_confirmed: bool) -> str:
    msg = (f"Shopping searches for \"{found['query']}\" are now on the user's screen ("
           + ", ".join(link["shop"] for link in found["links"]) + "). ")
    offers = found.get("offers") or []
    if offers:
        msg += ("Live offers, also on screen, cheapest first: "
                + "; ".join(f"{o['title'][:90]} at {o['shop']}, {o['price']:g} {o['currency']}" for o in offers)
                + ". State only these prices, say delivery is extra, and that they order and pay in the shop. ")
    else:
        msg += "No live offers were found. You don't know prices: never state one. "
    msg += "Tell them to match the part number on the old part before buying."
    if not model_confirmed:
        msg += " The model isn't confirmed, so warn them the part may not fit; ask for the label first if you can."
    return msg
