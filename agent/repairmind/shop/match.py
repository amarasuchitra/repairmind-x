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
         "protector", "strap", "sleeve", "bag", "keychain", "tshirt", "poster", "base", "breakout", "expansion", "kit",
         "ic", "sop"}  # the bare chip instead of a module that can be wired

# a spare for another make almost never fits
BRANDS = {"bosch", "siemens", "lg", "samsung", "whirlpool", "ifb", "godrej", "haier", "panasonic", "sony", "philips",
          "voltas", "daikin", "hitachi", "electrolux", "bajaj", "havells", "usha", "prestige", "crompton", "orient",
          "dyson", "motorola", "xiaomi", "redmi", "realme", "oneplus", "oppo", "vivo", "nokia", "apple", "iphone",
          "dell", "hp", "lenovo", "asus", "acer", "canon", "epson", "brother", "makita", "dewalt", "toshiba"}


def words(s: str) -> list[str]:
    s = s.lower().replace("ω", " ohm ")  # lower() turns both ohm signs into this one
    s = re.sub(r"(\d)[\s-]*(?:meters?|metres?|mtrs?)\b", r"\1m", s)
    s = re.sub(r"(\d)\s*x\s*(aaa?)\b", r"\1x\2", s)
    s = re.sub(r"(\d)[\s-]+(v|w|mah|mm|cm|m|a|ma|kg|g|k|ohm|leds?|bits?|pcs)\b", r"\1\2", s)
    s = re.sub(r"(\d)\.0\b", r"\1", s)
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
    parts = words(title)
    joined = have | {a + b for a, b in zip(parts, parts[1:])}

    def has(w: str) -> bool:
        # model numbers are written in many ways: HC-SR04 or HCSR04, WS2812 or WS2812B. But 3xAA is not 3xAAA.
        return w in have or (len(w) >= 4 and any(ch.isdigit() for ch in w) and any(
            t.endswith(w) or (w[-1].isdigit() and t.startswith(w) and t[len(w):].isalpha() and len(t) == len(w) + 1)
            for t in joined))

    share = sum(has(w) for w in asked) / len(asked)
    # "Turbidity sensor with Arduino Nano" and "cable for Arduino Nano" are about what comes first
    head = set(words(re.split(r"\b(?:with|for|compatible|using|works)\b", title.lower(), maxsplit=1)[0]))
    about = sum(w in head or (any(ch.isdigit() for ch in w) and has(w)) for w in asked) / len(asked) >= 0.5
    # every number asked for must be there: a DHT11 is not a DHT22, and a 0.91 inch screen is not a 0.96 inch one
    numbers = [w for w in asked if any(ch.isdigit() for ch in w)]
    addon = (have & ADDON) - set(words(query))
    brand = {w for w in asked if w in BRANDS} <= have
    return share >= 0.75 and about and brand and all(has(w) for w in numbers) and not addon, share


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
