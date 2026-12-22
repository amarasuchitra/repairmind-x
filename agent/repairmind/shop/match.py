"""Is this offer really the thing that was asked for, and which one is the best buy?

The cheapest result of a shop search is usually the wrong thing (a cable for the board, not the board), so an
offer only competes on price once its title matches.
"""

from __future__ import annotations

import math
import re

from .sources import Offer

STOP = {"a", "an", "and", "the", "for", "of", "with", "to", "in", "my", "new", "best", "cheap", "cheapest", "budget",
        "buy", "price", "online", "original", "compatible", "small", "mini", "board", "module", "or", "under", "good"}
# words that turn a title into an add-on for the thing instead of the thing itself
ADDON = {"cable", "case", "cover", "holder", "stand", "bracket", "mount", "shield", "enclosure", "sticker", "skin",
         "connector", "housing", "book", "manual", "remover", "screwdriver", "adapter", "adaptor", "tray",
         "protector", "strap", "sleeve", "bag", "keychain", "tshirt", "poster", "base", "breakout", "expansion", "kit"}


def words(s: str) -> list[str]:
    s = s.lower().replace("ω", " ohm ")  # lower() turns both ohm signs into this one
    s = re.sub(r"(\d)\s+(v|w|mah|mm|cm|m|a|ma|kg|g|k|ohm|leds?|bits?)\b", r"\1\2", s)
    out = []
    for w in re.findall(r"[a-z0-9]+(?:\.[0-9]+)?[a-z0-9]*", s):
        out.append(w[:-1] if len(w) > 3 and w.endswith("s") and not w.endswith("ss") and w[:-1].isalpha() else w)
    return out


def fits(query: str, title: str) -> tuple[bool, float]:
    """(a clear match?, share of the asked-for words in the title)"""
    asked = [w for w in dict.fromkeys(words(query)) if w not in STOP] or list(dict.fromkeys(words(query)))
    if not asked:
        return False, 0.0
    have = set(words(title))
    squashed = re.sub(r"[^a-z0-9]", "", title.lower())

    def has(w: str) -> bool:
        return w in have or (len(w) >= 4 and any(ch.isdigit() for ch in w) and w in squashed)

    share = sum(has(w) for w in asked) / len(asked)
    # a model or part number must be there: DHT11 is not DHT22
    numbers = [w for w in asked if len(w) >= 4 and any(ch.isdigit() for ch in w) and any(ch.isalpha() for ch in w)
               or w.isdigit() and len(w) >= 5]
    addon = (have & ADDON) - set(words(query))
    return share >= 0.6 and all(has(w) for w in numbers) and not addon, share


def pack_size(title: str) -> int:
    t = title.lower()
    m = (re.search(r"\b(?:pack|set|lot)\s*of\s*(\d{1,3})\b", t) or re.search(r"\b(\d{1,3})\s*(?:pcs|pieces|pack|nos)\b", t)
         or re.search(r"\((\d{1,3})\s*x\)", t))
    n = int(m[1]) if m else 1
    return n if 1 <= n <= 500 else 1


def cost_for(offer: Offer, qty: int) -> tuple[int, float]:
    """(how many to order, what that costs) to end up with at least qty pieces"""
    n = math.ceil(qty / pack_size(offer.title))
    return n, round(n * offer.price, 2)
