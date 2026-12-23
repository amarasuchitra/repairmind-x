/**
 * The case as solid models, cut to the parts that go in it: two halves with a lip that lines them up, screw posts,
 * corner brackets that locate each board, a grille for the speaker, windows for the sensors, thin wall over lights and
 * touch pads, and a slot for the USB plug. The solids come from Manifold, whose cuts and joins always give a closed,
 * printable body and take milliseconds, so the case follows the person's sliders. The same function runs in the tests.
 */
import type { CrossSection, Manifold, ManifoldToplevel } from "manifold-3d";
import { area, bbox, resample, type Pt, type ShellSpec } from "../sim/shell.ts";
import { CAD } from "./parts.gen.ts";
import { BOSS_R, type Layout, type Mount } from "./layout.ts";

/** M3 screw: hole it slides through, hole it bites into, and its head */
export const M3 = { clear: 3.4, pilot: 2.5, head: 6.2 };
export const LIP = 2;
const PLAY = 0.3;
const BRACKET = 1.4;
/** layers in the rounded edge */
const ROUND_STEPS = 10;

export interface CaseSolids { front: Manifold; back: Manifold; /** give the memory back once the meshes are read */ free: () => void }

export function buildCase(k: ManifoldToplevel, spec: ShellSpec, l: Layout): CaseSolids {
  const wall = Math.max(0.4, spec.wall), D = spec.depth / 2, inner = l.shell.innerHalf;
  const bin: { delete: () => void }[] = [];
  /** the kernel's objects live outside JavaScript's memory: remember each one so it can be freed */
  const T = <X extends { delete: () => void }>(x: X): X => { bin.push(x); return x; };
  const cut = (a: Manifold, b: Manifold) => T(a.subtract(b));
  const join = (all: Manifold[]) => T(k.Manifold.union(all));
  const outline = fitTo(resample(l.shell.profile, 144), l.shell.profile);
  const plan = T(new k.CrossSection([outline]));
  const biggest = (c: CrossSection): Pt[] => (c.toPolygons() as Pt[][]).reduce<Pt[]>((a, b) => (Math.abs(area(b)) > Math.abs(area(a)) ? b : a), []);

  /** The body: rings of the outline moved in by what the rounded edge takes away at each height, joined into a skin. */
  const body = (inset: number, half: number, round: number, side: 1 | -1): Manifold => {
    const flat = half - round, n = outline.length;
    const steps = round > 0.01 ? ROUND_STEPS : 0;
    const levels = [{ z: -0.0, d: inset }, ...(flat > 0.01 ? [{ z: flat, d: inset }] : []), ...Array.from({ length: steps }, (_, i) => { const a = ((i + 1) / steps) * (Math.PI / 2); return { z: flat + round * Math.sin(a), d: inset + round * (1 - Math.cos(a)) }; })];
    const pos: number[] = [], tri: number[] = [];
    for (const { z, d } of levels) {
      // each point goes to the nearest place on the cleanly moved outline, so sharp tips close up instead of crossing
      const ring = d < 0.01 ? outline : biggest(T(plan.offset(-d, "Miter", 4)));
      for (const q of outline) { const p = d < 0.01 || !ring.length ? q : nearest(ring, q); pos.push(p[0], p[1], z * side); }
    }
    const L = levels.length;
    const face = (a: number, b: number, c: number) => (side === 1 ? tri.push(a, b, c) : tri.push(a, c, b));
    for (let i = 1; i < L; i++) for (let j = 0; j < n; j++) {
      const a = (i - 1) * n + j, b = (i - 1) * n + ((j + 1) % n);
      face(a, b, b + n); face(a, b + n, a + n);
    }
    // the two flat ends, filled in properly even when the outline has notches
    for (const end of [0, L - 1]) {
      const at = end * n;
      const pts = Array.from({ length: n }, (_, j) => [pos[(at + j) * 3], pos[(at + j) * 3 + 1]] as Pt);
      for (const [a, b, c] of k.triangulate([pts], 1e-4)) if (end) face(at + a, at + b, at + c); else face(at + a, at + c, at + b);
    }
    const mesh = new k.Mesh({ numProp: 3, vertProperties: Float32Array.from(pos), triVerts: Uint32Array.from(tri) });
    return T(new k.Manifold(mesh));
  };
  const prism = (d: number, z0: number, z1: number) => T(T(T(plan.offset(-d, "Miter", 4)).extrude(z1 - z0)).translate(0, 0, z0));
  const rod = (x: number, y: number, r: number, z0: number, z1: number) => T(T(k.Manifold.cylinder(Math.abs(z1 - z0), r, r, r < 4 ? 32 : 72)).translate(x, y, Math.min(z0, z1)));
  /** a block in a part's turned footprint: from u0 to u1 along it and v0 to v1 across it, about its centre */
  const block = (c: Pt, turn: number, u: Pt, v: Pt, z0: number, z1: number) =>
    T(T(T(T(k.Manifold.cube([u[1] - u[0], v[1] - v[0], Math.abs(z1 - z0)])).translate(u[0], v[0], Math.min(z0, z1))).rotate(0, 0, turn)).translate(c[0], c[1], 0));

  /** Brackets at a board's corners, or a collar round a round part, standing on the wall it is fixed to. */
  const holders = (m: Mount, side: 1 | -1): Manifold[] => {
    const from = side * (inner + 0.2);
    if (m.round) {
      // round its middle, not the middle of its footprint, which the solder tabs pull to one side
      const at: Pt = [m.pos[0], m.pos[1]];
      const t = cut(rod(at[0], at[1], m.round + PLAY + BRACKET, from, side * (inner - 5)), rod(at[0], at[1], m.round + PLAY, side * (inner + 1), side * (inner - 6)));
      if (m.id !== "speaker") return [t];
      // its two solder tabs need a way out
      const tabs = CAD.speaker.pins["+"].at[1] * (m.flip ? -1 : 1), r = m.round + 3;
      return [cut(t, block(at, m.turn, [-9, 9], tabs < 0 ? [-r, 0] : [0, r], side * (inner - 0.3), side * (inner - 6)))];
    }
    // up past the edge of the circuit board, but never so tall that fingers can't get in beside it
    const tall = Math.min(16, Math.max(3, inner - side * (m.flip || side === 1 ? m.pos[2] : m.pos[2] + 1.6)));
    const hx = m.half[0] + PLAY, hy = m.half[1] + PLAY, leg = Math.min(5, hx * 0.6, hy * 0.6);
    const span = (s: number, h: number): Pt => (s > 0 ? [h - leg, h + BRACKET] : [-h - BRACKET, -h + leg]);
    const room = block(m.c, m.turn, [-hx, hx], [-hy, hy], side * (inner + 1), side * (inner - 20));
    // the end with the socket is held by the wall itself
    return ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as Pt[]).filter(([u]) => !(m.port && u < 0)).map(([u, v]) => cut(block(m.c, m.turn, span(u, hx), span(v, hy), from, side * (inner - tall)), room));
  };

  const half = (side: 1 | -1): Manifold => {
    const mine = l.mounts.filter((m) => m.side === (side === 1 ? "front" : "back"));
    const outer = body(0, D, Math.max(0, Math.min(spec.round, D)), side);
    let s = cut(outer, body(wall, inner, Math.max(0, Math.min(spec.round - wall, inner)), side));

    // thin places first, so the brackets round them stay whole
    const thin: Manifold[] = [];
    for (const m of mine) for (const o of m.open) if (o.kind === "thin" && wall > o.left + 0.2) {
      const p = rod(o.x, o.y, o.r, side * (inner - 0.5), side * (D - o.left));
      thin.push(o.inner ? cut(p, rod(o.x, o.y, o.inner, side * (inner - 1), side * D)) : p);
    }
    for (const m of mine) for (const o of m.open) if (o.kind === "pocket" && wall > o.left + 0.2)
      thin.push(block([o.x, o.y], o.turn, [-o.w / 2, o.w / 2], [-o.h / 2, o.h / 2], side * (inner - 0.5), side * (D - o.left)));
    if (thin.length) s = cut(s, join(thin));

    // what holds the parts, and the screw posts, trimmed to the outside of the body
    const posts = l.bosses.map((b) => rod(b.x, b.y, BOSS_R, 0, side * D));
    const add = [...mine.flatMap((m) => holders(m, side)), ...posts];
    if (add.length) s = join([s, T(join(add).intersect(outer))]);

    // the lip: a tongue on the front half, and a step for it in the back half
    if (wall >= 1.6) {
      const t = wall * 0.45;
      if (side === 1) {
        const tongue = cut(prism(wall - t, -LIP, 0.6), prism(wall, -LIP - 1, 1));
        // it stops short of the other half's posts
        s = join([s, l.bosses.length ? cut(tongue, join(l.bosses.map((b) => rod(b.x, b.y, BOSS_R + PLAY, -LIP - 1, 0)))) : tongue]);
      } else {
        const step = prism(wall - t - 0.2, -LIP - 0.3, 1);
        s = cut(s, l.bosses.length ? cut(step, join(l.bosses.map((b) => rod(b.x, b.y, BOSS_R, -LIP - 1, 2)))) : step);
      }
    }

    // openings, right through the wall
    const away: Manifold[] = [];
    for (const m of mine) for (const o of m.open) {
      const z0 = side * (inner - 0.6), z1 = side * (D + 2);
      if (o.kind === "round") away.push(rod(o.x, o.y, o.r, z0, z1));
      if (o.kind === "slot") away.push(block([o.x, o.y], o.turn, [-o.w / 2, o.w / 2], [-o.h / 2, o.h / 2], z0, z1));
      if (o.kind === "grille") for (const [x, y] of grille(o.r)) away.push(rod(o.x + x, o.y + y, 1.5, z0, z1));
    }
    for (const m of l.mounts) if (m.port) {
      const turn = (Math.atan2(m.port.out[1], m.port.out[0]) * 180) / Math.PI, h = m.port.h / 2 + 0.5, w = m.port.w / 2 + 0.5;
      away.push(block([m.port.at[0], m.port.at[1]], turn, [-1.4, wall + spec.round + 4], [-w, w], m.port.at[2] - h, m.port.at[2] + h));
    }
    const exit = cableExit(l);
    if (exit) {
      const turn = (Math.atan2(exit.out[1], exit.out[0]) * 180) / Math.PI;
      away.push(T(T(T(k.Manifold.cylinder(16, 2.5, 2.5, 40, true)).rotate(0, 90, turn)).translate(exit.at[0] + exit.out[0], exit.at[1] + exit.out[1], 0)));
    }
    // screws go in from the back and bite into the front
    for (const b of l.bosses) {
      if (side === 1) away.push(rod(b.x, b.y, M3.pilot / 2, -1, Math.min(l.screw - b.seat + 1.5, D - 1.2)));
      else away.push(rod(b.x, b.y, M3.clear / 2, 1, -D - 1), rod(b.x, b.y, M3.head / 2, -b.seat, -D - 1));
    }
    if (away.length) s = cut(s, join(away));
    // specks left where a cut grazes a corner would print as loose crumbs
    const bits = s.decompose().map(T);
    return bits.length > 1 ? bits.reduce((a, b) => (b.volume() > a.volume() ? b : a)) : s;
  };

  const front = half(1), back = half(-1);
  return { front, back, free: () => { for (const x of new Set(bin)) x.delete(); } };
}

/** Even points can miss the very tips: stretch them back over the outline they came from. */
function fitTo(q: Pt[], from: Pt[]): Pt[] {
  const a = bbox(q), b = bbox(from), sx = (b.x1 - b.x0) / (a.x1 - a.x0 || 1), sy = (b.y1 - b.y0) / (a.y1 - a.y0 || 1);
  return q.map(([x, y]) => [b.x0 + (x - a.x0) * sx, b.y0 + (y - a.y0) * sy]);
}

function nearest(ring: Pt[], q: Pt): Pt {
  let best: Pt = ring[0], d = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length], dx = b[0] - a[0], dy = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    const p: Pt = [a[0] + dx * t, a[1] + dy * t], e = Math.hypot(p[0] - q[0], p[1] - q[1]);
    if (e < d) { d = e; best = p; }
  }
  return best;
}

/** Hole centres for a speaker grille: a honeycomb inside radius r. */
export function grille(r: number): Pt[] {
  const out: Pt[] = [];
  const p = 5;
  for (let j = -6; j <= 6; j++) for (let i = -6; i <= 6; i++) {
    const x = (i + (j % 2 ? 0.5 : 0)) * p, y = j * p * 0.866;
    if (Math.hypot(x, y) <= r - 1.5) out.push([x, y]);
  }
  return out;
}

/** Where the wires of the parts outside leave: a round hole on the joint, so a plug need not fit through it. */
export function cableExit(l: Layout): { at: Pt; out: Pt } | null {
  if (!l.outside.length) return null;
  const ring = l.shell.innerProfile, n = ring.length, b = bbox(ring);
  let best: { at: Pt; out: Pt } | null = null, cost = Infinity;
  ring.forEach((q, i) => {
    const u = ring[(i + 1) % n], v = ring[(i - 1 + n) % n], k = Math.hypot(u[0] - v[0], u[1] - v[1]) || 1;
    if (l.bosses.some((o) => Math.hypot(o.x - q[0], o.y - q[1]) < BOSS_R + 7)) return;
    if (l.mounts.some((m) => m.port && Math.hypot(m.port.at[0] - q[0], m.port.at[1] - q[1]) < m.port.w + 6)) return;
    const c = q[1] - b.y0;
    if (c < cost) { cost = c; best = { at: q, out: [(u[1] - v[1]) / k, -(u[0] - v[0]) / k] }; }
  });
  return best;
}
