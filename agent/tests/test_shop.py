"""Product search: offers come only from shop answers, wrong items don't win on price, a dead shop breaks nothing."""

import asyncio
import json

import httpx
import pytest
from fastapi.testclient import TestClient

from repairmind import parts
from repairmind.shop import match, regions, search
from repairmind.shop.search import Item


def ucp(*products):
    return {"jsonrpc": "2.0", "id": 1, "result": {"structuredContent": {"products": list(products)}}}


def product(title, amount, shop="", url="https://a.example/p", available=True, currency="INR", vid=11, variant="Default Title"):
    v = {"id": f"gid://shopify/ProductVariant/{vid}", "title": variant, "price": {"amount": amount, "currency": currency},
         "availability": {"available": available}}
    if shop:
        v |= {"seller": {"name": shop, "domain": "a.example"}, "url": url}
    return {"title": title, "url": url, "media": [{"type": "image", "url": "https://img.example/1.jpg"}], "variants": [v]}


def woo(name, price, url="https://robu.in/product/x/", stock=True, minor=2):
    return {"name": name, "permalink": url, "is_in_stock": stock, "images": [],
            "prices": {"price": price, "currency_code": "INR", "currency_minor_unit": minor}}


class Shops:
    """Answers per host; anything not listed is down."""

    def __init__(self, **by_host):
        self.by_host = {k.replace("_", "."): v for k, v in by_host.items()}
        self.asked = []

    def __call__(self, request):
        self.asked.append(request)
        a = self.by_host.get(request.url.host)
        if a is None:
            return httpx.Response(503)
        return a if isinstance(a, httpx.Response) else httpx.Response(200, json=a)

    def find(self, q, **kw):
        return asyncio.run(search.find(q, transport=httpx.MockTransport(self), **kw))

    def find_all(self, items):
        return asyncio.run(search.find_all(items, transport=httpx.MockTransport(self)))


@pytest.fixture(autouse=True)
def fresh(monkeypatch):
    search._cache.clear()
    for k in ("RMX_SHOP_REGION", "RMX_SHOP_STORES", "SERPAPI_API_KEY", "RMX_PART_SHOPS", "RMX_AGENT_PROFILE_URL"):
        monkeypatch.delenv(k, raising=False)
    # a shop of the person's own, on WooCommerce
    monkeypatch.setenv("RMX_SHOP_STORES", "Robu|https://robu.in|woocommerce")


def test_offers_from_every_shop_are_ranked_and_the_cable_does_not_win():
    shops = Shops(
        catalog_shopify_com=ucp(product("Arduino Nano V3", 34900, "Maker Shop", "https://a.example/nano"),
                                product("USB cable for Arduino Nano", 4900, "Maker Shop", "https://a.example/cable")),
        robocraze_com=ucp(product("Arduino Nano R3 Board", 31900, url="https://robocraze.com/products/nano", vid=77)),
        quartzcomponents_com=ucp(product("Arduino Nano sold out", 19900, url="https://quartzcomponents.com/a", available=False),
                                 product("Arduino Nano Clone", 29900, url="https://quartzcomponents.com/b")))
    r = shops.find("Arduino Nano", qty=2)
    assert [(o.shop, o.price) for o in r.offers if o.match and o.in_stock][:3] == [("QuartzComponents", 299), ("Robocraze", 319), ("Maker Shop", 349)]
    assert r.offers[0].total == 598
    assert not next(o for o in r.offers if "USB cable" in o.title).match
    assert next(o for o in r.offers if o.shop == "Robocraze").cart_url == "https://robocraze.com/cart/77:{qty}"
    # shops that are down are named, and the others still count
    assert {s.name for s in r.sources if not s.ok} == {"ThinkRobotics", "Robu"}
    assert any("amazon.in" in lk["url"] for lk in r.links) and not r.marketplaces


def test_the_catalogue_is_asked_for_the_persons_country_and_budget():
    shops = Shops()
    shops.find("SG90 servo", max_price=200)
    body = json.loads(next(q for q in shops.asked if q.url.host == "catalog.shopify.com").content)
    cat = body["params"]["arguments"]["catalog"]
    assert cat["filters"]["ships_from"] == [{"country": "IN"}] and cat["filters"]["ships_to"] == {"country": "IN"} and cat["filters"]["price"] == {"max": 20000}
    assert body["params"]["arguments"]["meta"]["ucp-agent"]["profile"].startswith("https://")


def test_no_answer_means_no_price():
    r = Shops().find("drain pump 00145338")
    assert r.offers == [] and all(not s.ok for s in r.sources) and r.links


def test_unexpected_answers_and_foreign_links_or_currencies_are_dropped():
    r = Shops(catalog_shopify_com=ucp(product("DHT22 sensor", 500, "US Shop", currency="USD")),
              robocraze_com=ucp(product("DHT22 sensor", 100, url="https://evil.example/x")),
              robu_in=[woo("DHT22 sensor", "9900", url="javascript:alert(1)"), woo("DHT22 sensor", "0")],
              quartzcomponents_com=["nonsense"], thinkrobotics_com=ucp({"title": "DHT22", "variants": [3]})).find("DHT22 sensor")
    assert r.offers == []
    assert {s.name for s in r.sources if not s.ok} == {"QuartzComponents", "ThinkRobotics"}


def test_model_numbers_must_match_and_units_are_read():
    assert match.fits("DHT22 sensor", "DHT22 Temperature Humidity Sensor Module")[0]
    assert not match.fits("DHT22 sensor", "DHT11 Temperature Sensor")[0]
    assert match.fits("HC-SR04 ultrasonic sensor", "HCSR04 Ultrasonic Distance Sensor")[0]
    assert match.fits("WS2812 ring", "WS2812B LED Ring")[0] and match.fits("3xAA holder", "3 x AA Battery Holder")[0]
    assert not match.fits("3xAA battery holder", "3xAAA Battery Holder")[0]
    assert not match.fits("0.96 inch OLED display", "0.91 inch Blue OLED Display Module")[0]
    assert not match.fits("Samsung A52 battery", "Battery for Samsung Galaxy A32")[0]
    assert match.fits("5V relay module", "1 Channel 5 V Relay Module")[0]
    assert not match.fits("Arduino Nano", "Case for Arduino Nano")[0]


def test_packs_are_priced_for_the_number_needed():
    offers = Shops(robu_in=[woo("5mm LED red", "300"), woo("5mm LED red (Pack of 10)", "2000")]).find("5mm LED", qty=10).offers
    assert [(o.pack, o.order, o.total) for o in offers] == [(10, 1, 20.0), (1, 10, 30.0)]


def test_a_far_too_cheap_listing_is_flagged_and_not_the_pick():
    r = Shops(robu_in=[woo(f"ESP32 DevKit {i}", p) for i, p in enumerate(["40000", "42000", "45000", "3000"])]).find("ESP32 DevKit")
    assert r.offers[0].price == 400 and not r.offers[0].warning
    assert next(o for o in r.offers if o.price == 30).warning == "cheap"


def test_a_list_finds_the_single_shop_that_has_it_all():
    def answer(request):
        q = json.loads(request.content)["params"]["arguments"]["catalog"]["query"] if request.method == "POST" else request.url.params["search"]
        if request.url.host == "robu.in":
            return httpx.Response(200, json=[woo(q, "10000")])
        if request.url.host == "robocraze.com" and "servo" in q:
            return httpx.Response(200, json=ucp(product(q, 5000, url="https://robocraze.com/products/s")))
        return httpx.Response(503)
    results = asyncio.run(search.find_all([Item(query="SG90 servo"), Item(query="DHT22 sensor", qty=2)], transport=httpx.MockTransport(answer)))
    assert results[0].offers[0].shop == "Robocraze"
    assert search.one_shop(results) == [{"shop": "Robu", "total": 300.0, "count": 2,
                                         "picks": [{"item": 0, "offer": 1}, {"item": 1, "offer": 0}]}]


def test_google_shopping_only_with_a_key(monkeypatch):
    hit = {"shopping_results": [{"title": "SG90 servo", "source": "Amazon.in", "price": "₹99.00", "extracted_price": 99.0,
                                 "product_link": "https://www.google.com/shopping/product/1"},
                                {"title": "SG90 servo", "source": "Elsewhere", "price": "$1.00", "extracted_price": 1.0,
                                 "product_link": "https://www.google.com/shopping/product/2"}]}
    shops = Shops(serpapi_com=hit)
    assert shops.find("SG90 servo").offers == []
    assert not any(q.url.host == "serpapi.com" for q in shops.asked)
    monkeypatch.setenv("SERPAPI_API_KEY", "k")
    r = shops.find("SG90 servo")
    assert [(o.shop, o.price, o.in_stock) for o in r.offers] == [("Amazon.in", 99, None)] and r.marketplaces


def test_region_and_extra_shops(monkeypatch):
    assert regions.get("us").currency == "USD" and regions.get("xx").code == "IN"
    monkeypatch.setenv("RMX_SHOP_REGION", "GB")
    monkeypatch.setenv("RMX_SHOP_STORES", "Mine|https://mine.example/|shopify,Bad|http://x|shopify,Odd|https://y|magento")
    assert regions.get().code == "GB"
    assert [s.base for s in regions.stores(regions.get())] == ["https://mine.example"]


def test_answers_are_kept_for_a_while():
    shops = Shops(robu_in=[woo("SG90 servo", "9900")])
    shops.find("SG90 servo")
    n = sum(q.url.host == "robu.in" for q in shops.asked)
    shops.find("SG90 servo")
    assert sum(q.url.host == "robu.in" for q in shops.asked) == n == 1


def test_the_mechanic_hears_only_real_prices():
    found = parts.find("Bosch", "WAN28", "drain pump", "00145338")
    r = Shops(robu_in=[woo("Bosch 00145338 drain pump", "120000"), woo("Drain pump hose", "9900")]).find(found["query"])
    full = parts.add_offers(found, r)
    assert [o["price"] for o in full["offers"]] == [1200]
    assert "1200 INR" in parts.for_model(full, True) and "delivery is extra" in parts.for_model(full, True)
    assert "never state" in parts.for_model(parts.add_offers(found, Shops().find("nothing here")), True)


def test_api_checks_its_input():
    from repairmind.token_server import app
    c = TestClient(app)
    assert c.get("/api/shop/regions").json()["default"] == "IN"
    assert c.post("/api/shop/search", json={"items": []}).status_code == 422


def test_delivery_counts_and_a_shop_abroad_comes_last():
    def answer(request):
        if request.url.host != "catalog.shopify.com":
            return httpx.Response(503)
        cat = json.loads(request.content)["params"]["arguments"]["catalog"]
        def ship(p, amount):
            p["variants"][0]["fulfillment"] = {"methods": [{"type": "shipping", "availability": {"available": True},
                                                            "options": [{"total": {"amount": amount, "currency": "INR"}}]}]}
            return p
        near = [ship(product("SG90 servo", 9000, "Dear Post"), 10000), ship(product("SG90 servo", 12000, "Free Post"), 0)]
        far = [ship(product("SG90 servo", 5000, "Far Away"), 0), near[0]]
        return httpx.Response(200, json=ucp(*(near if "ships_from" in cat["filters"] else far)))
    r = asyncio.run(search.find("SG90 servo", transport=httpx.MockTransport(answer)))
    assert [(o.shop, o.delivery, o.abroad) for o in r.offers] == [("Free Post", 0, False), ("Dear Post", 100, False), ("Far Away", 0, True)]


def test_the_same_listing_twice_keeps_the_cart_and_the_delivery_charge():
    cat = product("SG90 servo", 9900, "Robocraze", "https://robocraze.com/products/s?ref=x")
    cat["variants"][0]["fulfillment"] = {"methods": [{"type": "shipping", "options": [{"total": {"amount": 4900, "currency": "INR"}}]}]}
    r = Shops(catalog_shopify_com=ucp(cat), robocraze_com=ucp(product("SG90 servo", 9900, url="https://robocraze.com/products/s", vid=5))).find("SG90 servo")
    assert [(o.cart_url, o.delivery) for o in r.offers] == [("https://robocraze.com/cart/5:{qty}", 49)]


def test_a_spare_for_another_make_is_not_a_match():
    assert not match.fits("Bosch washing machine drain pump", "LG Washing Machine Drain Pump")[0]
    assert match.fits("Bosch washing machine drain pump", "Bosch Washing Machine Drain Pump 144978")[0]


def test_a_product_that_only_comes_with_the_thing_is_not_the_thing():
    assert not match.fits("Arduino Nano", "Turbidity Sensor with Arduino Nano R3 Development Board")[0]
    assert match.fits("Samsung drain pump DC31-00054A", "DC31-00054A Drain Pump for Samsung Washers")[0]
