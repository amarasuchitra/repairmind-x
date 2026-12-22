import { useEffect, useState } from "react";
import { useI18n } from "../i18n";
import type { Key } from "../i18n/en";
import {
  addOrders, byShop, cartLink, deliveryFor, money, pick, removeOrder, searchShops, setRegion, setStatus, toOrder, useShop,
  type Found, type Item, type Offer, type Order, type Result,
} from "./shop.ts";
import "./shop.css";

/** Search the shops, compare what they ask right now, and keep track of what to order. */
export function Products({ buildItems }: { buildItems: Item[] | null }) {
  const { t } = useI18n();
  const { found, busy, error, region, orders } = useShop();
  const [q, setQ] = useState("");
  const [qty, setQty] = useState(1);
  const [max, setMax] = useState("");
  const [regions, setRegions] = useState<{ default: string; regions: { code: string; name: string }[] } | null>(null);
  useEffect(() => { fetch("/api/shop/regions").then((r) => (r.ok ? r.json() : null)).then(setRegions).catch(() => undefined); }, []);
  const go = () => { if (q.trim().length > 1) void searchShops([{ query: q.trim(), qty }], Number(max) > 0 ? Number(max) : undefined); };
  return (
    <div className="shop">
      <form className="shop-form" onSubmit={(e) => { e.preventDefault(); go(); }}>
        <input className="shop-q" value={q} maxLength={160} placeholder={t("shop.ph")} aria-label={t("shop.ph")} onChange={(e) => setQ(e.target.value)} />
        <label>{t("shop.qty")}<input type="number" min={1} max={500} value={qty} onChange={(e) => setQty(Math.min(500, Math.max(1, Math.round(Number(e.target.value)) || 1)))} /></label>
        <label>{t("shop.max")}<input type="number" min={1} value={max} placeholder={t("shop.any")} onChange={(e) => setMax(e.target.value)} /></label>
        {regions && (
          <label>{t("shop.region")}
            <select value={region || regions.default} onChange={(e) => setRegion(e.target.value)}>
              {regions.regions.map((r) => <option key={r.code} value={r.code}>{r.name}</option>)}
            </select>
          </label>
        )}
        <button className="lab-btn solid" disabled={busy || q.trim().length < 2}>{t("shop.search")}</button>
      </form>
      {!!buildItems?.length && <button className="lab-btn" disabled={busy} onClick={() => void searchShops(buildItems)}>{t("shop.build", { n: buildItems.length })}</button>}
      <div aria-live="polite">
        {busy && <p className="lab-muted"><span className="lab-spin" aria-hidden /> {t("shop.busy")}</p>}
        {error && <p className="shop-warn" role="alert">{t("common.serverDown")}</p>}
      </div>
      {found && (found.results.length === 1 ? <One r={found.results[0]} /> : <Many f={found} />)}
      {!found && !busy && !error && !orders.length && <p className="lab-muted">{t("shop.empty")}</p>}
      {orders.length > 0 && <Orders orders={orders} />}
    </div>
  );
}

function OfferRow({ r, o, best }: { r: Result; o: Offer; best: boolean }) {
  const { t } = useI18n();
  const { orders } = useShop();
  const [noPhoto, setNoPhoto] = useState(false);
  const added = orders.some((x) => x.id === o.url && x.status === "to_order");
  const notes = [
    o.pack > 1 ? t("shop.pack", { n: o.pack }) : "",
    o.in_stock === null ? t("shop.stockUnknown") : o.in_stock ? t("shop.inStock") : t("shop.soldOut"),
    o.delivery === null ? t("shop.deliveryUnknown") : o.delivery ? t("shop.delivery", { cost: money(o.delivery, o.currency) }) : t("shop.deliveryFree"),
  ].filter(Boolean).join(" · ");
  return (
    <li className={`shop-offer${best ? " best" : ""}${o.in_stock === false ? " out" : ""}`}>
      {o.image && !noPhoto ? <img src={o.image} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setNoPhoto(true)} /> : <span className="shop-noimg" aria-hidden />}
      <div className="shop-what">
        {best && <em>{t("shop.best")}</em>}
        <b>{o.title}</b>
        <small>{o.shop} · {notes}</small>
        {!o.match && <small className="shop-warn">{t("shop.maybe")}</small>}
        {o.abroad && <small className="shop-warn">{t("shop.abroad")}</small>}
        {o.warning && <small className="shop-warn">{t("shop.tooCheap")}</small>}
      </div>
      <div className="shop-price"><b>{money(o.total, o.currency)}</b>{o.order > 1 && <small>{o.order} × {money(o.price, o.currency)}</small>}</div>
      <div className="shop-act">
        <a className="ws-buy-btn" href={o.url} target="_blank" rel="noopener noreferrer">{t("shop.open")}</a>
        {o.in_stock !== false && <button className="ws-buy-btn" disabled={added} onClick={() => addOrders([toOrder(r, o)])}>{added ? t("shop.added") : t("shop.add")}</button>}
      </div>
    </li>
  );
}

function Sources({ results }: { results: Result[] }) {
  const { t } = useI18n();
  const down = [...new Map(results.flatMap((r) => r.sources).filter((s) => !s.ok).map((s) => [s.name, s])).values()];
  const names = [...new Set(results.flatMap((r) => r.sources.filter((s) => s.ok).map((s) => s.name)))];
  return (
    <>
      <p className="shop-note">{names.length > 0 && t("shop.checked", { shops: names.join(", "), time: new Date(results[0].checked_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) })} {t("shop.noDelivery")}</p>
      {down.length > 0 && <p className="shop-note shop-warn">{t("shop.down", { shops: down.map((s) => `${s.name} (${s.error})`).join(", ") })}</p>}
    </>
  );
}

function Elsewhere({ r }: { r: Result }) {
  const { t } = useI18n();
  return (
    <p className="shop-else"><span>{t(r.marketplaces ? "shop.elsewhere" : "shop.elsewhereNoPrice")}</span>
      {r.links.map((l) => <a key={l.shop} className="ws-buy-btn" href={l.url} target="_blank" rel="noopener noreferrer">{l.shop}</a>)}</p>
  );
}

function One({ r }: { r: Result }) {
  const { t } = useI18n();
  const [all, setAll] = useState(false);
  const best = pick(r);
  const clear = r.offers.filter((o) => o.match);
  const rows = all ? r.offers : (clear.length ? clear : r.offers).slice(0, 6);
  return (
    <section className="shop-results" aria-label={r.query}>
      <h2>{r.query}</h2>
      {rows.length ? <ul>{rows.map((o) => <OfferRow key={o.url + o.shop} r={r} o={o} best={o === best} />)}</ul> : <p>{t("shop.none")}</p>}
      {rows.length < r.offers.length && <button className="lab-btn ghost" onClick={() => setAll(true)}>{t("shop.more", { n: r.offers.length - rows.length })}</button>}
      <Sources results={[r]} />
      <Elsewhere r={r} />
    </section>
  );
}

function Many({ f }: { f: Found }) {
  const { t } = useI18n();
  const picks = f.results.map((r) => ({ r, o: pick(r) }));
  const got = picks.filter((p): p is { r: Result; o: Offer } => !!p.o);
  const cur = f.results[0].currency;
  const delivery = (offers: Offer[]) => {
    const d = deliveryFor(offers);
    return [d.known ? t("shop.plusDelivery", { cost: money(d.known, cur) }) : "", d.unknown ? t("shop.someUnknown", { n: d.unknown }) : ""].filter(Boolean).join(" ");
  };
  const addAll = (list: { r: Result; o: Offer }[]) => addOrders(list.map(({ r, o }) => toOrder(r, o)));
  return (
    <section className="shop-results" aria-label={t("shop.list")}>
      <h2>{t("shop.list")}</h2>
      <div className="shop-ways">
        {got.length > 0 && (
          <div className="shop-way">
            <b>{money(got.reduce((s, p) => s + p.o.total, 0), cur)}</b>
            <span>{t("shop.cheapest", { n: got.length, of: f.results.length, shops: new Set(got.map((p) => p.o.shop)).size })} {delivery(got.map((p) => p.o))}</span>
            <button className="lab-btn" onClick={() => addAll(got)}>{t("shop.addAll")}</button>
          </div>
        )}
        {f.one_shop.slice(0, 2).map((s) => (
          <div key={s.shop} className="shop-way">
            <b>{money(s.total, cur)}</b>
            <span>{t("shop.oneShop", { shop: s.shop, n: s.count, of: f.results.length })} {delivery(s.picks.map((p) => f.results[p.item].offers[p.offer]))}</span>
            <button className="lab-btn" onClick={() => addAll(s.picks.map((p) => ({ r: f.results[p.item], o: f.results[p.item].offers[p.offer] })))}>{t("shop.addAll")}</button>
          </div>
        ))}
      </div>
      {f.results.map((r, i) => (
        <details key={r.query + i} className="shop-item">
          <summary><span>{r.qty} × {r.query}</span><b>{picks[i].o ? `${money(picks[i].o!.total, cur)} · ${picks[i].o!.shop}` : t("shop.noMatch")}</b></summary>
          {r.offers.length > 0 && <ul>{r.offers.slice(0, 5).map((o) => <OfferRow key={o.url + o.shop} r={r} o={o} best={o === picks[i].o} />)}</ul>}
          <Elsewhere r={r} />
        </details>
      ))}
      <Sources results={f.results} />
    </section>
  );
}

function Orders({ orders }: { orders: Order[] }) {
  const { t } = useI18n();
  const todo = orders.filter((o) => o.status === "to_order");
  const rest = orders.filter((o) => o.status !== "to_order");
  const line = (o: Order) => (
    <li key={o.id}>
      <a href={o.url} target="_blank" rel="noopener noreferrer">{o.count} × {o.title}</a>
      <span className="shop-price">{money(o.price * o.count, o.currency)}</span>
      {o.status !== "to_order" && <span className={`shop-st ${o.status}`}>{t(`shop.st.${o.status}` as Key)}</span>}
      {o.status === "ordered" && <button className="ws-buy-btn" onClick={() => setStatus([o.id], "arrived")}>{t("shop.arrived")}</button>}
      <button className="ws-icon" aria-label={`${t("gd.remove")} ${o.title}`} onClick={() => removeOrder(o.id)}>×</button>
    </li>
  );
  return (
    <section className="shop-orders" aria-label={t("shop.orders")}>
      <h2>{t("shop.orders")}</h2>
      {byShop(todo).map((g) => {
        const cart = cartLink(g.orders);
        return (
          <div key={g.shop + g.currency} className="shop-group">
            <h3>{g.shop} <b>{money(g.total, g.currency)}</b></h3>
            <ul>{g.orders.map(line)}</ul>
            <div className="shop-act">
              {cart && <a className="lab-btn solid" href={cart} target="_blank" rel="noopener noreferrer">{t("shop.cart", { shop: g.shop })}</a>}
              <button className="lab-btn" onClick={() => setStatus(g.orders.map((o) => o.id), "ordered")}>{t("shop.didOrder")}</button>
            </div>
            {!cart && <p className="shop-note">{t("shop.byHand")}</p>}
          </div>
        );
      })}
      {rest.length > 0 && <ul>{rest.map(line)}</ul>}
      <p className="shop-note">{t("shop.youPay")}</p>
    </section>
  );
}
