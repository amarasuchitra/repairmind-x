"""The places offers come from. Every price here is read from a shop's own public interface at the time of the
search; nothing is estimated and no model is involved.

- Shopify Catalog: one search across the shops on Shopify that sell to the person's country. It is the interface
  Shopify provides for shopping assistants (https://shopify.dev/docs/agents/catalog/global-catalog), no key needed.
- A single Shopify shop: the same protocol on the shop's own address.
- A single WooCommerce shop: the public Store API its own product pages use.
- Google Shopping, only with SERPAPI_API_KEY: adds the big marketplaces, which have no open interface.
"""

from __future__ import annotations

import asyncio
import html
import os
import re
from urllib.parse import urlparse

import httpx
from pydantic import BaseModel

from .regions import Region, Store, stores

CATALOG_URL = "https://catalog.shopify.com/api/ucp/mcp"
# Shopify asks every assistant to name a public capability profile. This is their own example one; host your own
# and set RMX_AGENT_PROFILE_URL before offering the app to other people.
DEFAULT_PROFILE = "https://shopify.dev/ucp/agent-profiles/2026-08-25/valid-with-capabilities.json"
SERPAPI_URL = "https://serpapi.com/search.json"
HEADERS = {"User-Agent": "RepairMindX/0.1", "Accept": "application/json"}
PER_SOURCE = 20
CATALOG_LIMIT = 10  # the most Shopify gives an app without a sign-in
# currencies whose smallest unit is the whole unit
NO_MINOR = {"JPY", "KRW", "VND", "CLP", "ISK"}


class Offer(BaseModel):
    title: str
    shop: str
    price: float
    currency: str
    # None: the source doesn't say
    in_stock: bool | None = None
    url: str
    # a shop page with the item already in the cart ("{qty}" is filled in by the app); empty when there is none
    cart_url: str = ""
    image: str = ""
    # what the shop charges to deliver to the person's country; None when it doesn't say
    delivery: float | None = None
    # sold from outside the person's country as far as the source knows: slower, and import duty may be added
    abroad: bool = False
    source: str


class SourceError(Exception):
    """The source didn't answer usably; the message is safe to show."""


def _https(url: object, host: str = "") -> str:
    """The URL if it is a plain https link (on the given shop, if named), else an empty string."""
    s = str(url or "")
    u = urlparse(s)
    if u.scheme != "https" or not u.hostname or u.username or len(s) > 2000:
        return ""
    if host:
        a, b = u.hostname.removeprefix("www."), host.removeprefix("www.")
        if a != b and not a.endswith("." + b):
            return ""
    return s


def _text(s: object, n: int = 200) -> str:
    return " ".join(html.unescape(re.sub(r"<[^>]+>", " ", str(s or ""))).split())[:n]


def _money(amount: object, currency: str, minor: int | None = None) -> float | None:
    try:
        value = int(str(amount)) / 10 ** (minor if minor is not None else 0 if currency in NO_MINOR else 2)
    except ValueError:
        return None
    return round(value, 2) if value > 0 else None


async def _send(call) -> httpx.Response:
    try:
        return await call
    except httpx.TimeoutException:
        raise SourceError("took too long")
    except httpx.HTTPError:
        raise SourceError("couldn't be reached")


def _read(r: httpx.Response) -> object:
    try:
        if r.status_code == 429:
            raise SourceError("is busy, try again in a minute")
        r.raise_for_status()
        return r.json()
    except httpx.HTTPStatusError as e:
        raise SourceError(f"answered with error {e.response.status_code}")
    except ValueError:
        raise SourceError("couldn't answer this search")


async def _json(call) -> object:
    return _read(await _send(call))


# --- Shopify ----------------------------------------------------------------------------------------------------

def _delivery(variant: dict, currency: str) -> float | None:
    """The cheapest way the shop ships it, in the same currency as the price."""
    costs = []
    for m in (variant.get("fulfillment") or {}).get("methods") or []:
        if m.get("type") != "shipping" or (m.get("availability") or {}).get("available") is False:
            continue
        for o in m.get("options") or []:
            total = o.get("total") or {}
            if total.get("currency") == currency:
                costs.append(0.0 if total.get("amount") == 0 else _money(total.get("amount"), currency))
    return min((c for c in costs if c is not None), default=None)


def _shopify_offers(data: object, source: str, store: Store | None, region_stores: tuple[Store, ...] = ()) -> list[Offer]:
    result = data.get("result") if isinstance(data, dict) else None
    body = result.get("structuredContent") if isinstance(result, dict) else None
    if not isinstance(body, dict) or result.get("isError"):
        raise SourceError("couldn't answer this search")
    out = []
    for p in body.get("products") or []:
        media = [m.get("url") for m in p.get("media") or [] if m.get("type") == "image"]
        # one offer per shop: the cheapest variant that can be bought, or the cheapest one
        best: dict[str, tuple[tuple, Offer]] = {}
        for v in p.get("variants") or []:
            money = v.get("price") or {}
            currency = str(money.get("currency") or "")
            price = _money(money.get("amount"), currency)
            seller = v.get("seller") or {}
            url = _https(v.get("url") or p.get("url"), urlparse(store.base).hostname or "" if store else "")
            if price is None or not url:
                continue
            title, variant = _text(p.get("title")), _text(v.get("title"), 60)
            if variant and variant.lower() not in ("default title", title.lower()) and variant.lower() not in title.lower():
                title = f"{title} ({variant})"
            available = (v.get("availability") or {}).get("available")
            shop = store.name if store else _text(seller.get("name") or seller.get("domain") or urlparse(url).hostname, 60)
            if not store:  # the same shop under one name, however it signs itself in the catalogue
                shop = next((s.name for s in region_stores if _https(url, urlparse(s.base).hostname or "")), shop)
            num = re.search(r"/ProductVariant/(\d+)", str(v.get("id") or ""))
            cart = f"{store.base}/cart/{num[1]}:{{qty}}" if store and num and available is not False else ""
            offer = Offer(title=title, shop=shop, price=price, currency=currency,
                          in_stock=available if isinstance(available, bool) else None,
                          url=url, cart_url=cart, image=_https(media[0]) if media else "",
                          delivery=_delivery(v, currency), source=source)
            rank = (available is False, price)
            if shop not in best or rank < best[shop][0]:
                best[shop] = (rank, offer)
        out += [o for _, o in best.values()]
    return out


def _shopify_body(q: str, region: Region, catalog: bool, max_price: float | None, local: bool = False) -> dict:
    query: dict = {"query": q, "context": {"address_country": region.code, "currency": region.currency},
                   "pagination": {"limit": CATALOG_LIMIT if catalog else PER_SOURCE}}
    if catalog:
        query["filters"] = {"ships_to": {"country": region.code}, "available": True, "condition": ["new"]}
        if local:
            query["filters"]["ships_from"] = [{"country": region.code}]
        if max_price:
            query["filters"]["price"] = {"max": round(max_price * (1 if region.currency in NO_MINOR else 100))}
    profile = os.getenv("RMX_AGENT_PROFILE_URL", "").strip() or DEFAULT_PROFILE
    return {"jsonrpc": "2.0", "method": "tools/call", "id": 1, "params": {"name": "search_catalog", "arguments": {
        "meta": {"ucp-agent": {"profile": profile}}, "catalog": query}}}


async def shopify_catalog(c: httpx.AsyncClient, q: str, region: Region, max_price: float | None = None, local: bool = True) -> list[Offer]:
    """Shops that send from the person's own country, or (local=False) from anywhere that delivers there."""
    body = _shopify_body(q, region, True, max_price, local)
    r = await _send(c.post(CATALOG_URL, json=body))
    if r.status_code == 429:  # a long parts list can hit the limit for a moment
        await asyncio.sleep(2)
        r = await _send(c.post(CATALOG_URL, json=body))
    data = _read(r)
    offers = _shopify_offers(data, "Shopify shops", None, stores(region))
    return offers if local else [o.model_copy(update={"abroad": True}) for o in offers]


async def shopify_store(c: httpx.AsyncClient, q: str, region: Region, store: Store) -> list[Offer]:
    data = await _json(c.post(f"{store.base}/api/ucp/mcp", json=_shopify_body(q, region, False, None)))
    return _shopify_offers(data, store.name, store)


# --- WooCommerce --------------------------------------------------------------------------------------------------

async def woocommerce_store(c: httpx.AsyncClient, q: str, region: Region, store: Store) -> list[Offer]:
    data = await _json(c.get(f"{store.base}/wp-json/wc/store/v1/products", params={"search": q, "per_page": PER_SOURCE}))
    if not isinstance(data, list):
        raise SourceError("couldn't answer this search")
    out = []
    for p in data:
        prices = p.get("prices") or {}
        currency = str(prices.get("currency_code") or "")
        minor = prices.get("currency_minor_unit")
        price = _money(prices.get("price"), currency, minor if isinstance(minor, int) else None)
        url = _https(p.get("permalink"), urlparse(store.base).hostname or "")
        if price is None or not url:
            continue
        images = p.get("images") or []
        stock = p.get("is_in_stock")
        out.append(Offer(title=_text(p.get("name")), shop=store.name, price=price, currency=currency,
                         in_stock=stock if isinstance(stock, bool) else None, url=url,
                         image=_https(images[0].get("thumbnail") or images[0].get("src")) if images else "",
                         source=store.name))
    return out


# --- Google Shopping (needs the person's own key) -----------------------------------------------------------------

def google_key() -> str:
    return os.getenv("SERPAPI_API_KEY", "").strip()


async def google_shopping(c: httpx.AsyncClient, q: str, region: Region) -> list[Offer]:
    data = await _json(c.get(SERPAPI_URL, params={
        "engine": "google_shopping_light", "q": q, "gl": region.code.lower() if region.code != "GB" else "uk",
        "hl": "en", "api_key": google_key()}))
    if not isinstance(data, dict):
        raise SourceError("couldn't answer this search")
    symbols = {"INR": "₹", "USD": "$", "GBP": "£", "EUR": "€", "AUD": "$", "CAD": "$", "SGD": "$", "AED": "AED"}
    out = []
    for p in (data.get("shopping_results") or [])[:PER_SOURCE]:
        price, url = p.get("extracted_price"), _https(p.get("link") or p.get("product_link"))
        # the result carries no currency code: only trust it when the printed price is in the region's money
        if not isinstance(price, (int, float)) or price <= 0 or not url or symbols[region.currency] not in str(p.get("price")):
            continue
        out.append(Offer(title=_text(p.get("title")), shop=_text(p.get("source"), 60) or "Google Shopping", price=float(price),
                         currency=region.currency, url=url, image=_https(p.get("thumbnail")),
                         delivery=0.0 if re.match(r"free", str(p.get("delivery") or ""), re.I) else None, source="Google Shopping"))
    return out
