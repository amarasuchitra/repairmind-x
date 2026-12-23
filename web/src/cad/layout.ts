/**
 * Where everything sits in the finished case: which wall each part is fixed to, how it is turned, the opening it looks
 * out through, and where the screws go. Worked out from the parts' CAD sizes, headers and all, so the case that is cut
 * from it fits the real parts.
 *
 * Units are mm in the shell's own frame (see sim/shell.ts): x, y across the outline, z the depth, split at z = 0,
 * +z the front.
 */
import { bbox, buildShell, centroid, edgeDist, inside, type Pt, type Shell, type ShellSpec } from "../sim/shell.ts";
import type { Project } from "../build/project.ts";
import { CAD } from "./parts.gen.ts";
import type { Vec } from "./types.ts";

export type Opening =
  | { kind: "round"; x: number; y: number; r: number }
  | { kind: "slot"; x: number; y: number; w: number; h: number }
  /** a grille of small holes inside a circle */
  | { kind: "grille"; x: number; y: number; r: number }
  /** the wall is thinned from the inside, so light or a finger's touch gets through but nothing shows outside */
  | { kind: "thin"; x: number; y: number; r: number; inner?: number; left: number }
  /** a pocket in the inside of the wall, for the solder joints that stand up beside a part's face */
  | { kind: "pocket"; x: number; y: number; w: number; h: number; left: number };

interface Face { /** height of the part that rests against the wall */ seat: (wall: number) => number; open: Opening[]; back?: boolean }

/** Parts that must see, hear, shine or be touched through the wall. Openings are in the part's own frame. */
const FACE: Record<string, Face> = {
  ring: { seat: () => 3.2, open: [{ kind: "thin", x: 0, y: 0, r: 19, inner: 11, left: 0.8 }] },
  strip: { seat: () => 2.2, open: [{ kind: "thin", x: -16.65, y: 0, r: 5, left: 0.8 }, { kind: "thin", x: 16.65, y: 0, r: 5, left: 0.8 }] },
  speaker: { seat: () => 19.6, open: [{ kind: "grille", x: 0, y: 0, r: 16 }] },
  // close to the wall so a finger is felt; a thin wall can't take the whole pocket, so there it sits back a little
  touch: { seat: (wall) => Math.max(1.7, 3.9 - wall), open: [{ kind: "thin", x: 2.4, y: 0, r: 7, left: 1.6 }, { kind: "pocket", x: -6, y: 0, w: 2.8, h: 8.2, left: 0.8 }] },
  oled: { seat: () => 3.3, open: [{ kind: "slot", x: 0, y: 2.2, w: 23, h: 12.2 }] },
  button: { seat: () => 4.4, open: [{ kind: "round", x: 0, y: 0, r: 5 }] },
  led: { seat: () => 1, open: [{ kind: "round", x: 0, y: 0, r: 2.65 }] },
  light: { seat: () => 2.1, open: [{ kind: "round", x: 0, y: 0, r: 2.8 }] },
  mic: { seat: () => 3.2, open: [{ kind: "round", x: 0, y: 1.4, r: 0.8 }] },
  soundsensor: { seat: () => 12.2, open: [{ kind: "round", x: 12, y: 0, r: 2 }] },
  pir: { seat: () => 4.7, open: [{ kind: "round", x: 0, y: 0, r: 11.2 }] },
  distance: { seat: (wall) => 11.6 - wall, open: [{ kind: "round", x: -13, y: 0, r: 8.2 }, { kind: "round", x: 13, y: 0, r: 8.2 }] },
  temp: { seat: () => 9.4, open: [-8, -4, 0, 4, 8].map((x) => ({ kind: "slot" as const, x: 5.6 + x, y: 0, w: 1.6, h: 10 })) },
  // the battery box's own switch stays in reach through the back
  aa3: { seat: () => 20.1, open: [{ kind: "slot", x: 29, y: 15.5, w: 8, h: 11 }], back: true },
  aa4nimh: { seat: () => 21.1, open: [{ kind: "slot", x: 29.5, y: 23.5, w: 8, h: 11 }], back: true },
};

/** These live outside the case, on a cable, so the case only keeps a hole for the wires. */
export const OUTSIDE = new Set(["soil", "reed", "pump", "relay", "servo"]);

export interface Mount {
  uid: string;
  id: string;
  /** the part's own origin in the case */
  pos: Vec;
  /** degrees about z */
  turn: number;
  /** turned over, facing the back */
  flip: boolean;
  side: "front" | "back";
  /** footprint: centre, half sizes; and the depth it takes up */
  c: Pt; half: Pt; z0: number; z1: number;
  /** openings, in the case's frame; `turn` is for slots */
  open: (Opening & { turn: number })[];
  /** the socket reaches the wall here */
  port?: { at: Vec; out: Pt; w: number; h: number };
  /** the part's body as a circle, when round */
  round?: number;
}

export interface Boss { x: number; y: number; /** height the screw's head sits at, from the split, on the back */ seat: number; /** where the outside of the back is there */ skin: number }

export interface Layout {
  shell: Shell;
  mounts: Mount[];
  /** parts there was no room for */
  left: string[];
  outside: string[];
  bosses: Boss[];
  /** screw length to buy, mm */
  screw: number;
}

export const BOSS_R = 3.6;
/** room for a bracket (0.3 mm play and a 1.4 mm wall) between two parts */
const GAP = 2.2;
const DEG = Math.PI / 180;

/** A point of the part, in the case. */
export function toCase(m: Pick<Mount, "pos" | "turn" | "flip">, [x, y, z]: Vec): Vec {
  const [fy, fz] = m.flip ? [-y, -z] : [y, z];
  const c = Math.cos(m.turn * DEG), s = Math.sin(m.turn * DEG);
  return [m.pos[0] + x * c - fy * s, m.pos[1] + x * s + fy * c, m.pos[2] + fz];
}

const corners = (c: Pt, h: Pt, turn: number): Pt[] => {
  const k = Math.cos(turn * DEG), s = Math.sin(turn * DEG);
  return ([[-1, -1], [1, -1], [1, 1], [-1, 1], [0, -1], [1, 0], [0, 1], [-1, 0]] as Pt[]).map(([u, v]) => [c[0] + u * h[0] * k - v * h[1] * s, c[1] + u * h[0] * s + v * h[1] * k]);
};

type Rect = Pick<Mount, "c" | "half" | "turn" | "z0" | "z1">;
/** Do two parts come closer than the gap? Turned rectangles, by separating axes, and their depths. */
export function clash(a: Rect, b: Rect, gap = GAP): boolean {
  if (a.z0 >= b.z1 + gap / 2 || b.z0 >= a.z1 + gap / 2) return false;
  const d: Pt = [b.c[0] - a.c[0], b.c[1] - a.c[1]];
  for (const t of [a.turn, a.turn + 90, b.turn, b.turn + 90]) {
    const u: Pt = [Math.cos(t * DEG), Math.sin(t * DEG)];
    const reach = (r: Rect) => { const e: Pt = [Math.cos(r.turn * DEG), Math.sin(r.turn * DEG)]; return r.half[0] * Math.abs(e[0] * u[0] + e[1] * u[1]) + r.half[1] * Math.abs(-e[1] * u[0] + e[0] * u[1]); };
    if (Math.abs(d[0] * u[0] + d[1] * u[1]) >= reach(a) + reach(b) + gap) return false;
  }
  return true;
}

/** The part's own box: leads and plugs can bend out of the way, the body can't. */
function extent(id: string): { lo: Vec; hi: Vec } {
  const { min, max, body } = CAD[id];
  if (!body) return { lo: min, hi: max };
  return { lo: [-body[0] / 2, -body[1] / 2, 0], hi: [body[0] / 2, body[1] / 2, body[2]] };
}

export function layout(project: Project, spec: ShellSpec): Layout {
  // big parts in the middle is tidiest; when that leaves no room, try the boards first, or everything out to the edges
  let best: Layout | null = null;
  for (const way of [0, 1, 2, 3] as const) {
    const l = arrange(project, spec, way);
    if (!best || score(l) < score(best)) best = l;
    if (!score(best)) break;
  }
  return best!;
}

/** 0 when everything has a place and looks out of the front; a part left out counts most */
/** Parts people press, look at or shine a light with, that only fitted facing the back. */
export const facingBack = (l: Layout): string[] => l.mounts.filter((m) => FACE[m.id] && !FACE[m.id].back && m.id !== "speaker" && m.side === "back").map((m) => m.uid);
const score = (l: Layout) => l.left.length * 100 + facingBack(l).length;

function arrange(project: Project, spec: ShellSpec, way: 0 | 1 | 2 | 3): Layout {
  const shell = buildShell(spec, 72);
  const wall = Math.max(0.4, spec.wall);
  const inner = shell.innerHalf;
  /** the cavity's outline at a height: it narrows where the edges are rounded */
  const ringAt = (z: number) => shell.inner.find((l) => l.z >= Math.abs(z) - 1e-6)?.ring ?? shell.inner[shell.inner.length - 1].ring;
  const roomFor = (r: Rect) => {
    if (r.z0 < -inner - 0.01 || r.z1 > inner + 0.01) return false;
    const pts = corners(r.c, r.half, r.turn);
    // the narrowest outline it reaches is the one that matters
    const ring = ringAt(Math.max(Math.abs(r.z0), Math.abs(r.z1)));
    if (!pts.every((p) => inside(ring, p[0], p[1]) && edgeDist(ring, p[0], p[1]) > 0.8)) return false;
    // the outline can bulge in between two corners (a star's notches)
    const k = Math.cos(r.turn * DEG), s = Math.sin(r.turn * DEG);
    return !ringAt(0).some(([x, y]) => { const dx = x - r.c[0], dy = y - r.c[1]; return Math.abs(dx * k + dy * s) < r.half[0] + 0.8 && Math.abs(-dx * s + dy * k) < r.half[1] + 0.8; });
  };

  const placed = project.parts.filter((p) => CAD[p.id] && p.id !== "switch");
  const outside = placed.filter((p) => OUTSIDE.has(p.id)).map((p) => p.uid);
  const area = (id: string) => { const { lo, hi } = extent(id); return (hi[0] - lo[0]) * (hi[1] - lo[1]); };
  const rank = (id: string) => (CAD[id].port && ["usb", "lipo"].includes(id) ? 0 : id === "ring" ? 1 : id === "speaker" ? 2 : 3);
  const order = placed.filter((p) => !OUTSIDE.has(p.id)).sort((a, b) => (way % 2 ? 0 : rank(a.id) - rank(b.id)) || area(b.id) - area(a.id));
  const outward = way >= 2;
  const mid = centroid(shell.innerProfile);
  const b = bbox(shell.innerProfile);
  const known = new Map<string, number>();
  /** how far inside the cavity a point is */
  const depthAt = (c: Pt) => {
    const key = `${c[0].toFixed(1)},${c[1].toFixed(1)}`;
    let d = known.get(key);
    if (d === undefined) known.set(key, (d = inside(shell.innerProfile, c[0], c[1]) ? edgeDist(shell.innerProfile, c[0], c[1]) : -1));
    return d;
  };
  const mounts: Mount[] = [];
  const left: string[] = [];

  for (const p of order) {
    const { lo, hi } = extent(p.id);
    const face = FACE[p.id];
    const half: Pt = [(hi[0] - lo[0]) / 2, (hi[1] - lo[1]) / 2];
    const off: Pt = [(hi[0] + lo[0]) / 2, (hi[1] + lo[1]) / 2];
    const at = (c: Pt, turn: number, side: "front" | "back", lift = 1): Mount => {
      const flip = !!face && side === "back";
      const s = side === "front" ? 1 : -1;
      // face parts rest their front on the wall; the others stand their underside 1 mm off it
      const z = face ? s * (inner - face.seat(wall)) : side === "back" ? -inner + lift - lo[2] : inner - lift - hi[2];
      const k = Math.cos(turn * DEG), q = Math.sin(turn * DEG), oy = flip ? -off[1] : off[1];
      const pos: Vec = [c[0] - off[0] * k + oy * q, c[1] - off[0] * q - oy * k, z];
      const top = face ? face.seat(wall) : hi[2];
      const m: Mount = { uid: p.uid, id: p.id, pos, turn, flip, side, c, half, z0: flip ? z - top : z + lo[2], z1: flip ? z - lo[2] : z + top, open: [] };
      if (["ring", "speaker", "mic"].includes(p.id)) m.round = half[0];
      m.open = (face?.open ?? []).map((o) => { const v = toCase(m, [o.x, o.y, 0]); return { ...o, x: v[0], y: v[1], turn }; });
      return m;
    };
    const ok = (m: Mount) => !mounts.some((o) => clash(m, o)) && roomFor(m);
    let best: Mount | null = null, cost = Infinity;
    const port = CAD[p.id].port;
    if (port && ["usb", "lipo"].includes(p.id)) {
      // the socket's mouth goes to a wall: try every point of the outline, facing straight out
      const ring = shell.innerProfile, n = ring.length;
      for (let i = 0; i < n; i++) {
        const q = ring[i], u = ring[(i + 1) % n], v = ring[(i - 1 + n) % n];
        const l = Math.hypot(u[0] - v[0], u[1] - v[1]) || 1;
        const out: Pt = [(u[1] - v[1]) / l, -(u[0] - v[0]) / l];
        const turn = (Math.atan2(out[1], out[0]) / DEG + 180) % 360;
        const mouth = half[0] + (port.x !== undefined ? port.x - 3.2 - lo[0] : 0);
        // where the edges are rounded the floor is narrower than the middle: stand it up to where the wall is straight
        const lift = 1 + Math.max(0, spec.round - wall);
        for (const d of [1.2, 2, 3]) {
          const c: Pt = [q[0] - out[0] * (d + mouth), q[1] - out[1] * (d + mouth)];
          const m = at(c, turn, "back", lift);
          if (!ok(m)) continue;
          const y = toCase(m, [0, 0, port.z])[2];
          // low on the outline is easiest to reach with a cable, and a flat stretch closes best round the plug
          const bend = Math.abs(edgeDist(shell.profile, q[0], q[1]) - wall);
          const k = d * 6 + bend * 20 + (q[1] - b.y0) * 0.25;
          if (k < cost) { cost = k; m.port = { at: [q[0], q[1], y], out, w: port.w, h: port.h }; best = m; }
        }
      }
    }
    if (!best) {
      const step = Math.max(3, Math.max(b.x1 - b.x0, b.y1 - b.y0) / 32);
      for (const side of face ? (face.back ? (["back", "front"] as const) : (["front", "back"] as const)) : (["back"] as const)) {
        for (const turn of m45(p.id)) for (let x = b.x0; x <= b.x1; x += step) for (let y = b.y0; y <= b.y1; y += step) {
          const c: Pt = p.id === "ring" || p.id === "speaker" ? [x - ((x - mid[0]) % step), y - ((y - mid[1]) % step)] : [x, y];
          const deep = depthAt(c);
          if (deep < Math.min(half[0], half[1])) continue;
          const from = Math.hypot(c[0] - mid[0], c[1] - mid[1]);
          const k = (outward && p.id !== "ring" ? 200 - from : from) + (turn % 180 ? 2 : 0) + (turn % 90 ? 4 : 0) + (side === (face?.back ? "front" : "back") && face ? (p.id === "speaker" ? 25 : 500) : 0);
          if (k >= cost) continue;
          const m = at(c, turn, side);
          if (ok(m)) { best = m; cost = k; }
        }
      }
    }
    if (best) mounts.push(best); else left.push(p.uid);
  }

  // --- screws: as far apart as they will go, clear of every part ------------------------------------------------------
  const spots: Boss[] = [];
  for (const d of [0.2, 3, 7]) {
    const ring = shell.innerProfile;
    ring.forEach((q, i) => {
      const n = ring.length, u = ring[(i + 1) % n], v = ring[(i - 1 + n) % n], l = Math.hypot(u[0] - v[0], u[1] - v[1]) || 1;
      const x = q[0] - ((u[1] - v[1]) / l) * (BOSS_R + d), y = q[1] + ((u[0] - v[0]) / l) * (BOSS_R + d);
      if (!inside(ring, x, y) || edgeDist(ring, x, y) < BOSS_R - 0.4) return;
      if (mounts.some((m) => clash(m, { c: [x, y], half: [BOSS_R, BOSS_R], turn: m.turn, z0: -inner, z1: inner }, 2))) return;
      if (mounts.some((m) => m.port && Math.hypot(m.port.at[0] - x, m.port.at[1] - y) < BOSS_R + m.port.w)) return;
      // the screw's head needs a flat enough place: only where the back has not curved away too far
      const skin = [...shell.outer].reverse().find((k) => inside(k.ring, x, y) && edgeDist(k.ring, x, y) > BOSS_R * 0.6)?.z ?? 0;
      if (skin < 9) return;
      spots.push({ x, y, seat: skin - 3.4, skin });
    });
  }
  const bosses: Boss[] = [];
  const far = (s: Boss) => Math.min(...bosses.map((o) => Math.hypot(o.x - s.x, o.y - s.y)));
  if (spots.length) {
    bosses.push(spots.reduce((p, s) => (Math.hypot(s.x - mid[0], s.y - mid[1]) > Math.hypot(p.x - mid[0], p.y - mid[1]) ? s : p)));
    while (bosses.length < 4) { const s = spots.reduce((p, q) => (far(q) > far(p) ? q : p)); if (far(s) < 18) break; bosses.push(s); }
  }
  // one length for all of them: it must bite at least 6 mm into the front half and not come through it
  const need = Math.max(0, ...bosses.map((s) => s.seat)) + 6;
  const screw = [8, 10, 12, 16, 20, 25, 30, 35, 40, 45, 50, 60, 70, 80].find((l) => l >= need) ?? Math.ceil(need);
  // the head moves in or out so that the chosen length bites 7 mm everywhere
  for (const s of bosses) s.seat = Math.min(s.skin - 3.2, screw - 6);
  return { shell, mounts, left, outside, bosses: bosses.length >= 2 ? bosses : [], screw };
}

const m45 = (id: string) => (["ring", "speaker", "mic", "led", "light", "button"].includes(id) ? [0] : [0, 90, 45, 135]);

/** The smallest body, same shape, that takes everything; null when even three times the size won't do. */
export function growToFit(project: Project, spec: ShellSpec): ShellSpec | null {
  for (let k = 1; k <= 3; k *= 1.07) {
    const s = { ...spec, width: Math.ceil(spec.width * k), height: Math.ceil(spec.height * k), depth: Math.ceil(spec.depth * Math.min(k, 1.6)) };
    if (!score(layout(project, s))) return s;
  }
  return null;
}
