/**
 * Product search and the order list. Prices come from /api/shop, which reads them from the shops at that moment.
 * The app never orders or pays: it opens the shop's own page or cart, and the person says when they've ordered.
 */
import { useSyncExternalStore } from "react";
import type { Report } from "../build/engine.ts";

export interface Offer {
  title: string; shop: string; price: number; currency: string; in_stock: boolean | null; url: string; cart_url: string;
  image: string; /** what the shop says delivery costs; null when it doesn't say */ delivery: number | null; abroad: boolean; source: string; match: boolean; pack: number; order: number; total: number; warning: string;
}
export interface Result {
  query: string; qty: number; region: string; currency: string; checked_at: string; offers: Offer[];
  sources: { name: string; ok: boolean; found: number; error: string }[];
  links: { shop: string; url: string }[]; marketplaces: boolean;
}
export interface OneShop { shop: string; total: number; count: number; picks: { item: number; offer: number }[] }
export interface Found { results: Result[]; one_shop: OneShop[] }
/** What delivery adds for a set of offers: one charge per shop, and how many shops don't say. */
export function deliveryFor(offers: Offer[]): { known: number; unknown: number } {
  const shops = new Map<string, number | null>();
  for (const o of offers) {
    const had = shops.get(o.shop) ?? null;
    shops.set(o.shop, o.delivery === null ? had : Math.max(had ?? 0, o.delivery));
  }
  const all = [...shops.values()];
  return { known: all.reduce<number>((s, d) => s + (d ?? 0), 0), unknown: all.filter((d) => d === null).length };
}

export interface Item { query: string; qty: number }

export type Status = "to_order" | "ordered" | "arrived";
export interface Order {
  id: string; title: string; shop: string; price: number; currency: string; count: number; url: string; cart_url: string;
  image: string; status: Status; /** when the price was read */ checked_at: string; /** when the status last changed */ at: number;
}

export const money = (n: number, currency: string) => {
  try {
    return new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en", { style: "currency", currency, minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 }).format(n);
  } catch { return `${n} ${currency}`; }
};

/** What to type into a shop for each catalogue part: the app's friendly names find little. */
const SEARCH: Record<string, string> = {
  esp32: "ESP32 DevKit 38 pin", nano: "Nano V3 ATmega328P CH340", aa3: "3xAA battery holder", aa4nimh: "4xAA battery holder",
  lipo: "TP4056 charger module", usb: "5V 2A adapter", boost5: "MT3608 boost converter", switch: "rocker switch",
  mic: "INMP441 microphone", soundsensor: "sound sensor module", player: "DFPlayer Mini MP3", amp: "MAX98357A amplifier",
  speaker: "3W 4 ohm speaker", buzzer: "piezo buzzer", ring: "12 bit WS2812 RGB LED", strip: "WS2812B LED strip",
  led: "5mm LED", touch: "TTP223 touch sensor", button: "tactile push button", pir: "HC-SR501 PIR sensor",
  distance: "HC-SR04 ultrasonic sensor", light: "LDR sensor", temp: "DHT22 sensor", soil: "capacitive soil moisture",
  motion6: "MPU6050 sensor", reed: "magnetic reed switch", servo: "SG90 servo motor", vibe: "vibration motor module",
  pump: "mini submersible water pump", relay: "5V relay module", oled: "0.96 inch OLED display",
  passives: "resistor assortment kit", wires: "40pcs jumper wires",
};
export const itemsFor = (report: Report): Item[] =>
  report.bom.slice(0, 25).map((b) => ({ query: SEARCH[b.id] ?? b.name.replace(/\s*\(.*?\)/g, ""), qty: b.qty }));

/** The best buy for a search: a clear match that isn't known to be sold out or suspiciously cheap. */
export const pick = (r: Result): Offer | null => {
  const o = r.offers[0];
  return o && o.match && o.in_stock !== false && !o.warning ? o : null;
};

/** The shop's own cart with everything from it already inside, when every item can go in one link. */
export function cartLink(orders: Order[]): string {
  const parts = orders.map((o) => /^(https:\/\/[^/]+\/cart\/)(\d+):\{qty\}$/.exec(o.cart_url));
  if (!parts.length || parts.some((p) => !p || p[1] !== parts[0]![1])) return "";
  return parts[0]![1] + orders.map((o, i) => `${parts[i]![2]}:${o.count}`).join(",");
}

export function toOrder(r: Result, o: Offer): Order {
  return { id: o.url, title: o.title, shop: o.shop, price: o.price, currency: o.currency, count: o.order, url: o.url, cart_url: o.cart_url,
    image: o.image, status: "to_order", checked_at: r.checked_at, at: Date.now() };
}

export function byShop(orders: Order[]): { shop: string; orders: Order[]; total: number; currency: string }[] {
  const groups = new Map<string, Order[]>();
  for (const o of orders) { const k = `${o.shop}|${o.currency}`; groups.set(k, [...(groups.get(k) ?? []), o]); }
  return [...groups.values()].map((g) => ({ shop: g[0].shop, orders: g, currency: g[0].currency, total: g.reduce((s, o) => s + o.price * o.count, 0) }));
}

// --- what the assistant is told ------------------------------------------------------------------------------------

function deliveryText(offers: Offer[], currency: string): string {
  const d = deliveryFor(offers);
  return [d.known ? `plus ${money(d.known, currency)} delivery` : "", d.unknown ? `delivery not stated by ${d.unknown} shop${d.unknown > 1 ? "s" : ""}` : ""].filter(Boolean).join(", ") || "free delivery";
}

export function foundText(f: Found, top = 5): string {
  const list = f.results.length > 1;
  const lines = f.results.map((r, i) => {
    const head = `${list ? `ITEM ${i + 1}: ` : ""}"${r.query}" × ${r.qty}, prices read just now:`;
    const best = pick(r);
    const rows = r.offers.slice(0, list ? 2 : top).map((o, n) =>
      `  ${n + 1}. ${o.title.slice(0, 110)} at ${o.shop}: ${money(o.price, o.currency)}${o.order > 1 ? ` each, ${money(o.total, o.currency)} for ${o.order}` : ""}` +
      `${o.pack > 1 ? `, pack of ${o.pack}` : ""}, ${o.in_stock === null ? "stock not stated" : o.in_stock ? "in stock" : "SOLD OUT"}` +
      `, ${o.delivery === null ? "delivery cost not stated" : o.delivery ? `delivery ${money(o.delivery, o.currency)}` : "free delivery"}${o.abroad ? ", MAY SHIP FROM ABROAD (slower, import duty possible)" : ""}` +
      `${o.match ? "" : ", MAY NOT BE THE RIGHT ITEM"}${o.warning ? ", far cheaper than the others: check the listing" : ""}${o === best ? " <- best buy" : ""}`);
    if (!rows.length) rows.push("  No live offers found. Search links for other shops are on screen. Don't guess a price.");
    return [head, ...rows].join("\n");
  });
  if (list) {
    const got = f.results.map(pick).filter((o): o is Offer => !!o);
    const cur = f.results[0].currency;
    lines.push(`Cheapest everywhere: ${got.length} of ${f.results.length} items, ${money(got.reduce((s, o) => s + o.total, 0), cur)} from ${new Set(got.map((o) => o.shop)).size} shops, ${deliveryText(got, cur)}.`);
    for (const s of f.one_shop.slice(0, 2)) lines.push(`One shop: ${s.shop} has ${s.count} of ${f.results.length} for ${money(s.total, cur)}, ${deliveryText(s.picks.map((p) => f.results[p.item].offers[p.offer]), cur)}.`);
  }
  const down = [...new Set(f.results.flatMap((r) => r.sources.filter((s) => !s.ok).map((s) => s.name)))];
  if (down.length) lines.push(`Couldn't be checked: ${down.join(", ")}.`);
  lines.push("Item prices do not include delivery; the shop's checkout shows the final amount. All offers are on the person's screen; they order and pay in the shop.");
  return lines.join("\n").slice(0, 5800);
}

export function ordersText(orders: Order[]): string {
  if (!orders.length) return "";
  return "ORDER LIST: " + orders.slice(0, 15).map((o, i) => `${i + 1}. ${o.count} × ${o.title.slice(0, 60)} from ${o.shop} (${o.status.replace("_", " ")})`).join("; ") + ".";
}

// --- shared by the panel and the assistant's tools -----------------------------------------------------------------

const ORDERS = "rmx.orders", REGION = "rmx.shop.region";
export interface ShopState { found: Found | null; busy: boolean; error: string; region: string; orders: Order[] }

function load<T>(key: string, fallback: T, ok: (x: unknown) => boolean): T {
  try { const x: unknown = JSON.parse(localStorage.getItem(key) ?? "null"); return ok(x) ? (x as T) : fallback; } catch { return fallback; }
}
let state: ShopState = { found: null, busy: false, error: "", region: load(REGION, "", (x) => typeof x === "string"), orders: load<Order[]>(ORDERS, [], Array.isArray) };
const listeners = new Set<() => void>();
function put(patch: Partial<ShopState>) {
  state = { ...state, ...patch };
  try {
    if (patch.orders) localStorage.setItem(ORDERS, JSON.stringify(state.orders));
    if (patch.region !== undefined) localStorage.setItem(REGION, JSON.stringify(state.region));
  } catch { /* private mode: kept for this visit */ }
  listeners.forEach((f) => f());
}
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
export const shopNow = () => state;
export const useShop = () => useSyncExternalStore(subscribe, shopNow, shopNow);

export const setRegion = (region: string) => put({ region, found: null });

let latest = 0;
/** Search the shops. A newer search wins over one still running. */
export async function searchShops(items: Item[], maxPrice?: number): Promise<Found | string> {
  const mine = ++latest;
  put({ busy: true, error: "", found: null });
  let out: Found | string;
  try {
    const r = await fetch("/api/shop/search", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: items.map((i) => ({ query: i.query.slice(0, 160), qty: i.qty })), region: state.region, max_price: maxPrice ?? null }),
    });
    out = r.ok ? ((await r.json()) as Found) : "server";
  } catch { out = "server"; }
  if (mine === latest) put(typeof out === "string" ? { busy: false, error: out } : { busy: false, found: out });
  return out;
}

export const addOrders = (more: Order[]) => put({
  orders: [...state.orders.filter((o) => !more.some((m) => m.id === o.id && o.status === "to_order")), ...more.map((m) =>
    // the same thing ordered before stays as its own line
    state.orders.some((o) => o.id === m.id && o.status !== "to_order") ? { ...m, id: `${m.id}#${m.at}` } : m)].slice(-100),
});
export const setStatus = (ids: string[], status: Status) =>
  put({ orders: state.orders.map((o) => (ids.includes(o.id) ? { ...o, status, at: Date.now() } : o)) });
export const removeOrder = (id: string) => put({ orders: state.orders.filter((o) => o.id !== id) });
