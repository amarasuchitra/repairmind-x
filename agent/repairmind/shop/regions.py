"""Where the person shops: currency, the shops asked directly, and the shops that only get a search link.

Set the default with RMX_SHOP_REGION (IN if unset); the app can also ask for another region per search.
Add shops with RMX_SHOP_STORES ("Name|https://shop.example|shopify,Other|https://other.example|woocommerce").
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from typing import Literal
from urllib.parse import urlparse

Platform = Literal["shopify", "woocommerce"]


@dataclass(frozen=True)
class Store:
    name: str
    base: str  # https://shop.example, no trailing slash
    platform: Platform


@dataclass(frozen=True)
class Region:
    code: str
    name: str
    currency: str
    stores: tuple[Store, ...] = ()
    links: tuple[tuple[str, str], ...] = ()


def _google(code: str) -> tuple[str, str]:
    return ("Google Shopping", f"https://www.google.com/search?tbm=shop&gl={code.lower()}&q={{q}}")


def _links(code: str, amazon: str, ebay: str) -> tuple[tuple[str, str], ...]:
    return (("Amazon", f"https://www.{amazon}/s?k={{q}}"), ("eBay", f"https://www.{ebay}/sch/i.html?_nkw={{q}}"),
            ("iFixit", "https://www.ifixit.com/Search?query={q}"), _google(code))


REGIONS: dict[str, Region] = {r.code: r for r in (
    # Robu, Amazon and Flipkart turn away anything that isn't a person's browser, so they get a search link instead
    Region("IN", "India", "INR", stores=(
        Store("Robocraze", "https://robocraze.com", "shopify"),
        Store("QuartzComponents", "https://quartzcomponents.com", "shopify"),
        Store("ThinkRobotics", "https://thinkrobotics.com", "shopify"),
    ), links=(
        ("Amazon.in", "https://www.amazon.in/s?k={q}"),
        ("Flipkart", "https://www.flipkart.com/search?q={q}"),
        ("Robu", "https://robu.in/?s={q}&post_type=product"),
        _google("IN"),
    )),
    Region("US", "United States", "USD", links=_links("US", "amazon.com", "ebay.com")),
    Region("GB", "United Kingdom", "GBP", links=_links("GB", "amazon.co.uk", "ebay.co.uk")),
    Region("DE", "Germany", "EUR", links=_links("DE", "amazon.de", "ebay.de")),
    Region("AU", "Australia", "AUD", links=_links("AU", "amazon.com.au", "ebay.com.au")),
    Region("CA", "Canada", "CAD", links=_links("CA", "amazon.ca", "ebay.ca")),
    Region("AE", "United Arab Emirates", "AED", links=(("Amazon.ae", "https://www.amazon.ae/s?k={q}"), _google("AE"))),
    Region("SG", "Singapore", "SGD", links=(("Amazon.sg", "https://www.amazon.sg/s?k={q}"), _google("SG"))),
)}


def get(code: str = "") -> Region:
    for c in (code, os.getenv("RMX_SHOP_REGION", "")):
        r = REGIONS.get((c or "").strip().upper())
        if r:
            return r
    return REGIONS["IN"]


def extra_stores() -> tuple[Store, ...]:
    out = []
    for item in os.getenv("RMX_SHOP_STORES", "").split(","):
        bits = [b.strip() for b in item.split("|")]
        if len(bits) != 3:
            continue
        name, base, platform = bits
        u = urlparse(base)
        if name and u.scheme == "https" and u.hostname and platform in ("shopify", "woocommerce"):
            out.append(Store(name[:30], f"https://{u.netloc}", platform))  # type: ignore[arg-type]
    return tuple(out)


def stores(region: Region) -> tuple[Store, ...]:
    extra = extra_stores()
    return tuple(s for s in region.stores if s.base not in {e.base for e in extra}) + extra
