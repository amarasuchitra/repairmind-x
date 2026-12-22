// Product search: what the assistant is told, and the cart links the order list builds.
import assert from "node:assert/strict";
import { test } from "node:test";
import { analyze } from "../src/build/engine.ts";
import { editProject } from "../src/workspace/tools.ts";
import { addOrders, byShop, cartLink, deliveryFor, foundText, itemsFor, ordersText, pick, setStatus, shopNow, toOrder } from "../src/shop/shop.ts";

const offer = (x = {}) => ({ title: "SG90 servo", shop: "Robocraze", price: 99, currency: "INR", in_stock: true, url: "https://robocraze.com/products/sg90",
  cart_url: "https://robocraze.com/cart/77:{qty}", image: "", delivery: null, abroad: false, source: "Robocraze", match: true, pack: 1, order: 2, total: 198, warning: "", ...x });
const result = (offers, x = {}) => ({ query: "SG90 servo", qty: 2, region: "IN", currency: "INR", checked_at: "2026-12-22T10:00:00+00:00", offers,
  sources: [{ name: "Robu", ok: false, found: 0, error: "took too long" }], links: [], marketplaces: false, ...x });

test("the assistant hears prices with their doubts, and none when there are none", () => {
  const text = foundText({ results: [result([offer(), offer({ title: "Servo horn", match: false, in_stock: null })])], one_shop: [] });
  assert.match(text, /1\. SG90 servo at Robocraze: ₹99 each, ₹198 for 2, in stock, delivery cost not stated <- best buy/);
  assert.match(text, /MAY NOT BE THE RIGHT ITEM/);
  assert.match(text, /Couldn't be checked: Robu/);
  assert.match(foundText({ results: [result([])], one_shop: [] }), /Don't guess a price/);
});

test("an unclear, sold out or suspicious offer is never the best buy", () => {
  assert.ok(pick(result([offer()])));
  for (const bad of [{ match: false }, { in_stock: false }, { warning: "cheap" }]) assert.equal(pick(result([offer(bad)])), null);
});

test("one cart link holds everything from a shop, and only when every item can go in it", () => {
  const a = toOrder(result([]), offer());
  const b = toOrder(result([]), offer({ url: "https://robocraze.com/products/nano", cart_url: "https://robocraze.com/cart/88:{qty}", order: 1 }));
  assert.equal(cartLink([a, b]), "https://robocraze.com/cart/77:2,88:1");
  assert.equal(cartLink([a, { ...b, cart_url: "" }]), "");
  assert.equal(cartLink([a, { ...b, cart_url: "https://other.example/cart/88:{qty}" }]), "");
  assert.equal(byShop([a, b])[0].total, 297);
});

test("ordering again keeps what was already ordered", () => {
  const o = toOrder(result([]), offer());
  addOrders([o]); addOrders([o]);
  assert.equal(shopNow().orders.length, 1);
  setStatus([o.id], "ordered");
  addOrders([o]);
  assert.deepEqual(shopNow().orders.map((x) => x.status), ["ordered", "to_order"]);
  assert.match(ordersText(shopNow().orders), /1\. 2 × SG90 servo from Robocraze \(ordered\)/);
});

test("every catalogue part gets a search a shop understands", () => {
  const p = ["nano", "usb", "ring"].reduce((x, id) => editProject(x, { tool: "add_part", why: "", args: [{ key: "id", value: id }] }).project, null);
  assert.ok(itemsFor(analyze(p)).some((i) => i.query === "12 bit WS2812 RGB LED"));
});

test("delivery is counted once per shop, and shops that don't say are counted", () => {
  assert.deepEqual(deliveryFor([offer({ delivery: 40 }), offer({ delivery: 60 }), offer({ shop: "Other" })]), { known: 60, unknown: 1 });
});
