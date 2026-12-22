/**
 * What parts really look like. A model says where a part is and how big; this gives it the shape a repairer would
 * recognise: fan blades, a wire guard, a finned motor, a circuit board with its chips, a screw with its thread. Every
 * shape keeps the size it was given (only cords and wires run past it), so a detailed part sits where the plain block did.
 */
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import type { HoloPart } from "./scene.ts";

export const LOOKS = [
  "blades", "cage", "motor", "disc", "pulley", "gear", "coil", "drum", "lens", "can", "screw", "knob", "ring",
  "pcb", "chip", "battery", "keyboard", "screen", "plug", "vented", "heatsink", "port", "arm", "panel",
  "tyre", "spokes",
] as const;
export type LookId = (typeof LOOKS)[number];

const BY_WORD: [LookId, RegExp][] = [
  ["tyre", /\bt[iy]re\b(?! lever)/], ["spokes", /spoke/],
  ["cage", /guard(?! clip)|grille|cage/], ["blades", /blade(?! cap)|impeller|propeller|\bfan\b/], ["motor", /motor|compressor|\bpump\b(?! filter)/],
  ["pulley", /pulley|roller|wheel/], ["gear", /gear|sprocket|cog/], ["coil", /spring|coil|heating element|element/],
  ["drum", /drum|tub\b|basket/], ["lens", /lens|camera/], ["screw", /screw|bolt/], ["knob", /knob|dial|\bcap\b/],
  ["disc", /platter|\bmat\b|disc|disk brake|plate\b/], ["can", /capacitor|bearing|shaft|spindle|filter|stand|fuse/],
  ["pcb", /(?<!key)board|pcb|memory|\bram\b|ssd|storage|drive\b(?! belt)/], ["chip", /chip|processor|regulator|resistor|sensor/],
  ["battery", /battery|cell/], ["keyboard", /keyboard|keypad|keys/], ["screen", /screen|display|lcd/],
  ["plug", /plug|charger|power cable|cord/], ["heatsink", /heatsink|heat sink|radiator|fins/], ["port", /port|socket|connector|jack|switch|button/],
  ["arm", /tonearm|\barm\b|lever|handle/], ["vented", /back.?cover|back.?panel|rear.?panel|bottom.?cover|vent/],
];
const ROUND = new Set<LookId>(["blades", "cage", "motor", "disc", "pulley", "gear", "coil", "drum", "lens", "can", "screw", "knob", "ring", "tyre", "spokes"]);

/** The look a part should have: what the model asked for, or what its name says. */
export function lookOf(p: Pick<HoloPart, "name" | "label" | "shape"> & { look?: string }): LookId | null {
  if (LOOKS.includes(p.look as LookId)) return p.look as LookId;
  const own = p.name.replace(/_/g, " ").toLowerCase();
  // its own name decides before its label: "power_plug" labelled "Power cable" is a plug either way
  for (const words of [own, p.label.toLowerCase()]) for (const [k, re] of BY_WORD) if (re.test(words)) {
    if (p.shape === "torus" && k !== "cage" && k !== "coil" && k !== "tyre") return "ring";
    return k;
  }
  return p.shape === "torus" ? "ring" : p.shape === "cylinder" ? "can" : p.shape === "box" ? "panel" : null;
}

type G = THREE.BufferGeometry;
const at = (g: G, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): G => {
  if (rx) g.rotateX(rx); if (ry) g.rotateY(ry); if (rz) g.rotateZ(rz);
  return g.translate(x, y, z);
};
const box = (w: number, h: number, d: number, r = 0.12): G => new RoundedBoxGeometry(w, h, d, 2, Math.min(0.045, Math.min(w, h, d) * Math.min(0.49, r * 2)));
const cyl = (r1: number, r2: number, h: number, n = 40, open = false): G => new THREE.CylinderGeometry(r1, r2, h, n, 1, open);
const tor = (r: number, t: number, n = 64, k = 8): G => new THREE.TorusGeometry(r, t, k, n).rotateX(Math.PI / 2);
/** a turned part: pairs of radius and height, spun round y */
const lathe = (pts: [number, number][], n = 48): G => new THREE.LatheGeometry(pts.map(([x, y]) => new THREE.Vector2(x, y)), n);
const tube = (pts: THREE.Vector3[], r: number, n = 32): G => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), n, r, 8);
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const around = <T,>(n: number, f: (a: number, i: number) => T): T[] => Array.from({ length: n }, (_, i) => f((i / n) * Math.PI * 2, i));

/** One fan blade: a swept, twisted sheet from the hub to the rim. */
function blade(r0: number, r1: number, h: number, a0: number): G {
  const U = 14, W = 8, pos: number[] = [], idx: number[] = [];
  for (let i = 0; i <= U; i++) {
    const u = i / U, r = r0 + (r1 - r0) * u;
    const width = 0.55 + 0.5 * Math.sin(Math.PI * Math.min(1, u * 0.72 + 0.14)) * (u > 0.85 ? Math.sqrt(Math.max(0.12, 1 - ((u - 0.85) / 0.15) ** 2)) : 1);
    for (let j = 0; j <= W; j++) {
      const v = j / W - 0.5, a = a0 + u * 0.5 + v * width;
      pos.push(Math.cos(a) * r, -v * h * (1.05 - 0.45 * u) * 0.9 + Math.sin((v + 0.5) * Math.PI) * h * 0.12, Math.sin(a) * r);
    }
  }
  for (let i = 0; i < U; i++) for (let j = 0; j < W; j++) { const q = i * (W + 1) + j; idx.push(q, q + 1, q + W + 1, q + 1, q + W + 2, q + W + 1); }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.setAttribute("uv", new THREE.Float32BufferAttribute(new Array((pos.length / 3) * 2).fill(0), 2));
  return g;
}

/** Round parts, axis along y, diameter w and length h. */
function round(k: LookId, w: number, h: number, tube0: number): G[] {
  const r = w / 2;
  switch (k) {
    case "blades": {
      const H = Math.max(h, w * 0.14);
      return [...around(w > 0.7 ? 5 : 9, (a) => blade(r * 0.2, r, H, a)), lathe([[0, H * 0.55], [r * 0.14, H * 0.5], [r * 0.21, H * 0.3], [r * 0.22, -H * 0.4], [0, -H * 0.4]])];
    }
    case "cage": {
      const t = w * 0.0045, dome = Math.max(h, w * 0.1);
      const wire = (a: number) => tube([0.16, 0.45, 0.75, 0.94, 1].map((u) => V(Math.cos(a) * r * u, dome * (1 - u ** 4), Math.sin(a) * r * u)), t, 14);
      return [...around(44, wire), tor(r, t * 3, 80), at(tor(r * 0.7, t * 1.4, 72), 0, dome * 0.76), at(tor(r * 0.42, t * 1.4, 64), 0, dome * 0.97),
        at(cyl(r * 0.17, r * 0.17, t * 4), 0, dome), at(tor(r * 0.17, t * 2, 40), 0, dome)];
    }
    case "motor": return [
      lathe([[0, h * 0.5], [r * 0.45, h * 0.5], [r * 0.86, h * 0.42], [r * 0.92, h * 0.34], [r * 0.92, -h * 0.34], [r * 0.86, -h * 0.42], [r * 0.45, -h * 0.5], [0, -h * 0.5]]),
      ...around(24, (a) => at(new THREE.BoxGeometry(r * 0.12, h * 0.6, r * 0.05), r * 0.95, 0, 0, 0, -a)),
      at(cyl(r * 0.13, r * 0.13, h * 0.3, 20), 0, h * 0.62), at(tor(r * 0.3, r * 0.035, 40), 0, h * 0.5),
      ...around(4, (a) => at(cyl(r * 0.06, r * 0.06, h * 0.05, 6), Math.cos(a) * r * 0.62, h * 0.48, Math.sin(a) * r * 0.62)),
    ];
    case "disc": return [lathe([[r * 0.03, h / 2], [r * 0.96, h / 2], [r, h * 0.3], [r, -h * 0.3], [r * 0.94, -h / 2], [r * 0.03, -h / 2]], 72),
      ...[0.34, 0.5, 0.64, 0.76, 0.87].map((u) => at(tor(r * u, r * 0.0035, 72, 6), 0, h / 2))];
    case "pulley": return [lathe([[0, h / 2], [r, h / 2], [r, h * 0.36], [r * 0.72, h * 0.12], [r * 0.72, -h * 0.12], [r, -h * 0.36], [r, -h / 2], [0, -h / 2]]), at(cyl(r * 0.2, r * 0.2, h * 1.3, 16), 0, 0)];
    case "gear": return [cyl(r * 0.84, r * 0.84, h), ...around(18, (a) => at(new THREE.BoxGeometry(r * 0.2, h, r * 0.15), r * 0.9, 0, 0, 0, -a)), cyl(r * 0.25, r * 0.25, h * 1.3)];
    case "coil": return [tube(Array.from({ length: 121 }, (_, i) => { const a = (i / 120) * Math.PI * 14; return V(Math.cos(a) * r * 0.94, h * (i / 120 - 0.5), Math.sin(a) * r * 0.94); }), Math.max(r * 0.05, 0.006), 260)];
    case "drum": return [cyl(r, r, h, 64, true), at(tor(r, r * 0.03), 0, h / 2), at(tor(r, r * 0.03), 0, -h / 2), at(cyl(r, r, h * 0.02, 64), 0, -h / 2),
      ...around(3, (a) => at(box(r * 0.16, h * 0.86, r * 0.1), r * 0.92, 0, 0, 0, -a)),
      ...[-0.3, -0.1, 0.1, 0.3].flatMap((y) => around(28, (a) => at(new THREE.TorusGeometry(r * 0.03, r * 0.006, 4, 10), 0, h * y, r * 1.002, 0, a)))];
    case "lens": return [cyl(r, r, h * 0.7), at(tor(r * 0.8, r * 0.08), 0, h * 0.35), at(new THREE.SphereGeometry(r * 0.6, 24, 10, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.4, 1), 0, h * 0.35)];
    case "screw": {
      const head = Math.min(h * 0.3, r * 0.9), s = r * 0.5, L = h - head;
      return [lathe([[0, h / 2], [r * 0.55, h / 2 - head * 0.05], [r, h / 2 - head * 0.6], [r, h / 2 - head], [s, h / 2 - head], [s * 0.9, -h * 0.4], [0, -h / 2]], 28),
        at(new THREE.BoxGeometry(r * 1.1, head * 0.16, r * 0.2), 0, h / 2), at(new THREE.BoxGeometry(r * 0.2, head * 0.16, r * 1.1), 0, h / 2),
        tube(Array.from({ length: 49 }, (_, i) => { const a = (i / 48) * Math.PI * 12; return V(Math.cos(a) * s, h / 2 - head - (i / 48) * L * 0.85, Math.sin(a) * s); }), s * 0.13, 110)];
    }
    case "knob": return [lathe([[0, h / 2], [r * 0.8, h / 2], [r * 0.94, h * 0.36], [r, -h * 0.4], [r, -h / 2], [0, -h / 2]]), ...around(20, (a) => at(new THREE.BoxGeometry(r * 0.08, h * 0.7, r * 0.09), r * 0.98, -h * 0.06, 0, 0, -a))];
    case "tyre": {
      const T = tube0 || h / 2 || r * 0.1, R = r - T;
      // an open casing, so the tube can be seen to come out of it, with tread blocks round the outside
      const casing = lathe(Array.from({ length: 19 }, (_, i): [number, number] => { const a = -2.35 + (i / 18) * 4.7; return [R + Math.cos(a) * T, Math.sin(a) * T]; }), 96);
      return [casing, at(tor(R - T * 0.7, T * 0.1, 96), 0, T * 0.71), at(tor(R - T * 0.7, T * 0.1, 96), 0, -T * 0.71),
        ...around(72, (a, i) => at(new THREE.BoxGeometry(T * 0.14, T * 0.5, r * 0.045), R + T, (i % 2 ? 1 : -1) * T * 0.32, 0, 0, 0, 0).rotateY(-a))];
    }
    case "spokes": return Array.from({ length: 32 }, (_, i) => {
      const a = (i / 32) * Math.PI * 2, s = i % 2 ? 1 : -1, lean = (i % 4 < 2 ? 1 : -1) * 0.9;
      return tube([V(Math.cos(a + lean) * r * 0.1, s * h * 0.45, Math.sin(a + lean) * r * 0.1), V(Math.cos(a) * r, 0, Math.sin(a) * r)], r * 0.006, 2);
    });
    case "ring": return [tor(r, tube0, 96, 12), at(tor(r * 1.0, tube0 * 0.35, 96, 6), 0, tube0)];
    default: { // a turned can with a rounded shoulder and a seam
      const b = Math.min(r, h) * 0.18;
      return [lathe([[0, h / 2], [r - b, h / 2], [r - b * 0.3, h / 2 - b * 0.3], [r, h / 2 - b], [r, -h / 2 + b], [r - b * 0.3, -h / 2 + b * 0.3], [r - b, -h / 2], [0, -h / 2]]),
        at(tor(r, r * 0.012), 0, h * 0.28), at(tor(r, r * 0.012), 0, -h * 0.28)];
    }
  }
}

/** Flat and boxy parts. Built lying down, with the face up (y); long side along x. */
function flat(k: LookId, w: number, t: number, d: number): G[] {
  const top = t / 2, m = Math.min(w, d);
  const on = (x: number, z: number, bw: number, bh: number, bd: number) => at(box(bw * m, bh * m, bd * m, 0.06), x * w, top + (bh * m) / 2, z * d);
  switch (k) {
    case "pcb": return [box(w, t, d, 0.2), on(0, 0, 0.3, 0.05, 0.3), on(-0.3, 0.22, 0.2, 0.05, 0.14), on(0.28, -0.24, 0.24, 0.04, 0.16), on(-0.28, -0.26, 0.12, 0.07, 0.12), on(0.32, 0.26, 0.26, 0.1, 0.12), on(0.12, 0.34, 0.12, 0.03, 0.06), on(-0.08, 0.34, 0.12, 0.03, 0.06),
      ...[[-0.42, 0], [-0.42, 0.12], [0.42, 0.04], [0.16, -0.34]].map(([x, z]) => at(cyl(m * 0.035, m * 0.035, m * 0.13, 18), x * w, top + m * 0.065, z * d)),
      ...Array.from({ length: 12 }, (_, i) => on(-0.18 + i * 0.03, 0.44, 0.012, 0.03, 0.05)),
      // copper tracks running from the main chip
      ...[[0, 0.14, -0.3, 0.2], [0.1, 0, 0.42, 0.04], [-0.1, 0, -0.42, 0], [0.05, -0.14, 0.28, -0.24], [0, 0.14, 0.12, 0.34], [-0.05, -0.14, -0.28, -0.26]].map(([x0, z0, x1, z1]) =>
        tube([V(x0 * w, top, z0 * d), V(x0 * w, top, (z0 + z1) * 0.5 * d), V(x1 * w, top, (z0 + z1) * 0.5 * d), V(x1 * w, top, z1 * d)], m * 0.006, 24)),
      ...[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, z]) => at(tor(m * 0.03, m * 0.008, 20, 6), x * (w / 2 - m * 0.06), top, z * (d / 2 - m * 0.06)))];
    case "chip": { const n = 7; return [box(w * 0.82, t, d * 0.82, 0.08), at(tor(m * 0.05, m * 0.008, 16, 5), -w * 0.3, top, -d * 0.3),
      ...Array.from({ length: n }, (_, i) => [-1, 1].flatMap((s) => [at(new THREE.BoxGeometry((w * 0.5) / n, t * 0.25, d * 0.12), ((i + 0.5) / n - 0.5) * w * 0.76, -t * 0.25, s * d * 0.45), at(new THREE.BoxGeometry(w * 0.12, t * 0.25, (d * 0.5) / n), s * w * 0.45, -t * 0.25, ((i + 0.5) / n - 0.5) * d * 0.76)])).flat()]; }
    case "battery": { const n = Math.max(2, Math.min(4, Math.round(w / d))); return [
      ...Array.from({ length: n }, (_, i) => at(box((w / n) * 0.95, t, d * 0.96, 0.25), ((i + 0.5) / n - 0.5) * w, 0, 0)),
      at(box(w * 0.5, t * 0.1, d * 0.4, 0.2), 0, top, 0), ...[-0.05, 0, 0.05].map((x) => at(tube([V(x * w, 0, -d / 2), V(x * w, t * 0.6, -d * 0.6), V(x * w * 0.6, t * 0.2, -d * 0.72)], m * 0.012, 14)))]; }
    case "keyboard": { const cols = 14, rows = 5; return [box(w, t * 0.5, d, 0.2), ...Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => {
      const space = r === rows - 1 && c >= 4 && c <= 9;
      if (space && c !== 4) return null;
      const x = space ? 0 : ((c + 0.5) / cols - 0.5) * w * 0.95;
      return at(box((w / cols) * (space ? 5.6 : 0.78), t * 0.6, (d / rows) * 0.76, 0.1), x - (space ? w * 0.034 * 0 : 0), t * 0.4, ((r + 0.5) / rows - 0.5) * d * 0.94);
    })).flat().filter((g): g is G => !!g)]; }
    case "screen": return [box(w, t, d, 0.25), at(box(w * 0.93, t * 0.12, d * 0.9, 0.2), 0, top, 0), at(cyl(m * 0.012, m * 0.012, t * 0.2, 14), 0, top, -d * 0.475)];
    case "heatsink": { const n = 14; return [at(box(w, t * 0.3, d, 0.1), 0, -t * 0.35, 0), ...Array.from({ length: n }, (_, i) => at(new THREE.BoxGeometry((w / n) * 0.35, t * 0.8, d * 0.96), ((i + 0.5) / n - 0.5) * w, t * 0.1, 0))]; }
    case "vented": { const n = 11; return [box(w, t, d, 0.25), ...Array.from({ length: n }, (_, i) => [-1, 1].map((s) => at(box(w * 0.022, t * 0.35, d * 0.24, 0.2), ((i + 0.5) / n - 0.5) * w * 0.62, top, s * d * 0.24))).flat(),
      ...[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, z]) => at(tor(m * 0.025, m * 0.008, 20, 6), x * (w / 2 - m * 0.08), top, z * (d / 2 - m * 0.08)))]; }
    case "port": return [box(w, t, d, 0.15), at(box(w * 0.72, t * 0.2, d * 0.5, 0.2), 0, top, 0), at(box(w * 0.5, t * 0.3, d * 0.14, 0.1), 0, top, 0)];
    default: return [box(w, t, d, 0.18), at(box(w * 0.9, t * 0.06, d * 0.9, 0.2), 0, top, 0)];
  }
}

/** The part's shape, centred on the origin, in its own size. */
export function detail(p: HoloPart & { look?: string }): G {
  const k = lookOf(p);
  const [a = 1, b = a, c = a] = p.size;
  let gs: G[];
  if (!k) gs = [new THREE.SphereGeometry(a / 2, 40, 24)];
  else if (p.shape === "torus") gs = round(k, a, 0, b).map((g) => g.rotateX(Math.PI / 2));
  else if (k === "arm" && p.shape === "box") {
    // along the longest side: a bent tube with a counterweight at one end and a rest at the other
    const L = Math.max(a, b, c), r = Math.min(a, b, c) * 0.32;
    gs = [tube([V(0, 0, -L * 0.36), V(0, 0, L * 0.1), V(-r * 2.4, -r, L * 0.36), V(-r * 1.2, -r * 1.5, L * 0.5)], r, 40), at(cyl(r * 3.2, r * 3.2, L * 0.12, 36), 0, 0, -L * 0.43, Math.PI / 2), at(cyl(r * 4, r * 4.6, r * 5, 36), 0, -r * 2, -L * 0.28), at(tor(r * 5.4, r * 0.5, 40), 0, -r * 4, -L * 0.28)];
    if (L === a) gs.forEach((g) => g.rotateY(Math.PI / 2)); else if (L === b) gs.forEach((g) => g.rotateX(Math.PI / 2));
  } else if (k === "plug" && p.shape === "box") {
    const L = Math.max(a, b, c), r = Math.min(a, b, c) * 0.5;
    gs = [box(r * 2, r * 1.8, L * 0.55, 0.22), at(box(r * 1.3, r * 1.2, L * 0.24, 0.3), 0, 0, L * 0.36), ...[-0.5, 0.5].map((x) => at(cyl(r * 0.16, r * 0.16, L * 0.4, 14), x * r, 0, -L * 0.45, Math.PI / 2)),
      tube([V(0, 0, L * 0.45), V(0, -r * 0.3, L * 0.9), V(r * 1.4, -r * 0.7, L * 1.35), V(r * 0.6, -r * 0.8, L * 1.9)], r * 0.24, 40)];
    if (L === a) gs.forEach((g) => g.rotateY(Math.PI / 2));
  } else if (ROUND.has(k)) {
    if (p.shape === "cylinder") {
      gs = round(k, Math.max(a, b), c, 0);
      if (k === "can" && Math.abs(a - b) > 0.01) gs = [cyl(a / 2, b / 2, c, 48)];
    } else {
      // a round part given as a box: its axis is the side that differs most from the other two
      const s = [a, b, c], ax = s.map((x, i) => Math.abs(x - (s[(i + 1) % 3] + s[(i + 2) % 3]) / 2)).reduce((m, x, i, l) => (x > l[m] ? i : m), 1);
      const dia = Math.min(...s.filter((_, i) => i !== ax));
      gs = round(k, dia, s[ax], dia * 0.05).map((g) => (ax === 0 ? g.rotateZ(-Math.PI / 2) : ax === 2 ? g.rotateX(Math.PI / 2) : g));
    }
  } else if (p.shape === "box") {
    // the thin side is the face; it looks toward the outside of the device
    const thin = Math.min(a, b, c), away = (i: number) => (p.position[i] >= (i === 1 ? 0.5 : 0) ? 1 : -1);
    if (thin === b) { gs = flat(k, a, b, c); if (p.out[1] < 0 && k !== "keyboard") gs.forEach((g) => g.rotateX(Math.PI)); }
    else if (thin === c) gs = flat(k, a, c, b).map((g) => g.rotateX((Math.PI / 2) * (p.out[2] ? Math.sign(p.out[2]) : away(2))));
    else gs = flat(k, c, a, b).map((g) => g.rotateX(Math.PI / 2).rotateY((Math.PI / 2) * (p.out[0] ? Math.sign(p.out[0]) : away(0))));
  } else gs = [cyl(a / 2, b / 2, c)];
  // one mesh: every piece without an index, and only the attributes the shader reads
  const bare = gs.map((g) => { const n = g.index ? g.toNonIndexed() : g; for (const x of Object.keys(n.attributes)) if (x !== "position" && x !== "normal") n.deleteAttribute(x); return n; });
  const copies = p.copies?.length ? p.copies.flatMap(([x, y, z]) => bare.map((g) => g.clone().translate(x, y, z))) : bare;
  return mergeGeometries(copies) ?? new THREE.BoxGeometry(a, b, c);
}
