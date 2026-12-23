/**
 * The circuit laid out on the desk: a real breadboard with its real hole grid, the board pushed into named holes (or
 * standing beside it, when it is too wide), every module round it, and every wire from an exact pin to an exact hole.
 *
 * Nothing here is drawn by eye. A wire end is either a pin from the part's CAD model or a hole of the breadboard, and
 * the test walks the finished layout as a circuit and compares it with the checker's own list of wires.
 *
 * Units are mm. x runs along the breadboard's rows (row 1 at −x), y across it (hole a at −y), z is up from its face.
 */
import { BY_ID } from "../build/parts.ts";
import { short, type Report } from "../build/engine.ts";
import type { Project } from "../build/project.ts";
import { wireList } from "../workspace/precision.ts";
import { CAD } from "./parts.gen.ts";
import { ends, type End } from "./pins.ts";
import type { Join, Vec } from "./types.ts";

export const PITCH = 2.54;
/** height of a breadboard */
export const BB_H = 8.5;
const COLS = "abcdefghij";
/** across the board: a to e, the gap, f to j */
const COL_Y: Record<string, number> = Object.fromEntries([...COLS].map((c, i) => [c, i < 5 ? -13.97 + i * PITCH : 3.81 + (i - 5) * PITCH]));

export interface Breadboard { rows: 30 | 63; w: number; h: number }
export const board30: Breadboard = { rows: 30, w: 82.5, h: 54.5 };
export const board63: Breadboard = { rows: 63, w: 165, h: 54.5 };

export type RailId = "5V" | "GND" | "3V3";
/** the far pair of rails carries 5 V and ground, the near pair 3.3 V */
const RAIL_Y: Record<RailId, number> = { "5V": 21.59, GND: 19.05, "3V3": -19.05 };

export interface Spot {
  /** what the person looks for: "hole j7", "the red + rail", "the pin marked DIN on the light ring" */
  text: string;
  at: Vec;
  dir: Vec;
  /** the piece of metal it lands on, for the circuit check: "L7", "R7", "rail 5V", "<uid>.<pin>" */
  net: string;
  kind: "hole" | "rail" | Join;
}

export type Run =
  | { kind: "wire"; a: Spot; b: Spot; colour: string }
  | { kind: "resistor"; a: Spot; b: Spot; ohms: number }
  | { kind: "capacitor"; a: Spot; b: Spot };

export interface BenchMove {
  /** the checker's wire number, or 0 for getting the breadboard ready */
  n: number;
  prep?: "seat" | "stand" | "5V" | "GND" | "3V3" | "capacitor";
  runs: Run[];
  /** the parts it is about */
  about: string[];
}

export interface Placed { uid: string; id: string; pos: Vec; /** degrees about z */ turn: number }

export interface Bench {
  bb: Breadboard;
  parts: Placed[];
  prep: BenchMove[];
  wires: BenchMove[];
  /** board pin → the free half-row it is joined to, when the board sits in the breadboard */
  rowOf: Record<string, string>;
  seated: boolean;
  size: { x0: number; x1: number; y0: number; y1: number; top: number };
}

export const turned = ([x, y, z]: Vec, deg: number): Vec => {
  const c = Math.round(Math.cos((deg * Math.PI) / 180)), s = Math.round(Math.sin((deg * Math.PI) / 180));
  return [x * c - y * s, x * s + y * c, z];
};
export const placeAt = (v: Vec, p: { pos: Vec; turn: number }): Vec => { const q = turned(v, p.turn); return [q[0] + p.pos[0], q[1] + p.pos[1], q[2] + p.pos[2]]; };

export const rowX = (bb: Breadboard, row: number) => (row - (bb.rows + 1) / 2) * PITCH;
/** the rails come in groups of five holes with a gap between */
export function railXs(bb: Breadboard): number[] {
  const groups = bb.rows === 30 ? 5 : 10, span = groups * 6 - 2;
  return Array.from({ length: groups * 5 }, (_, i) => (Math.floor(i / 5) * 6 + (i % 5) - span / 2) * PITCH);
}

export const RAIL_NAME: Record<RailId, string> = {
  "5V": "the red + rail along the top edge", GND: "the blue − rail along the top edge", "3V3": "the red + rail along the bottom edge",
};

/** What a resistor's four bands say (three for its value, gold for 5 %). */
const DIGITS = ["black", "brown", "red", "orange", "yellow", "green", "blue", "violet", "grey", "white"];
export function bands(ohms: number): string[] {
  let e = 0, m = ohms;
  while (m >= 100) { m /= 10; e++; }
  return [DIGITS[Math.floor(m / 10)], DIGITS[Math.round(m) % 10], DIGITS[e], "gold"];
}
export const ohmText = (o: number) => (o >= 1000 ? `${o / 1000} kΩ` : `${o} Ω`);

export function bench(project: Project, report: Report): Bench | null {
  const board = report.board;
  const boardUid = project.parts.find((p) => p.id === board?.id)?.uid;
  if (!board || !boardUid) return null;
  return layout(project, report, boardUid, board30) ?? layout(project, report, boardUid, board63);
}

function layout(project: Project, report: Report, boardUid: string, bb: Breadboard): Bench | null {
  const boardId = report.board!.id;
  const seated = boardId === "nano";
  const used = new Set<string>();
  let full = false;
  const parts: Placed[] = [];
  const byUid = new Map<string, Placed>();
  const put = (p: Placed) => { parts.push(p); byUid.set(p.uid, p); };

  // --- the board ------------------------------------------------------------------------------------------------
  const rowOf: Record<string, string> = {};
  if (seated) {
    // rows 1 to 15, one line of pins in column d and the other in h: both sides keep free holes
    put({ uid: boardUid, id: boardId, pos: [rowX(bb, 8), 1.27, PITCH], turn: 0 });
    for (const [name, pin] of Object.entries(CAD[boardId].pins)) {
      const row = Math.round((pin.at[0] + 17.78) / PITCH) + 1;
      rowOf[name] = `${pin.at[1] > 0 ? "R" : "L"}${row}`;
      used.add(`${pin.at[1] > 0 ? "h" : "d"}${row}`);
      // the holes under the board can't be reached
      for (const c of ["e", "f", "g"]) used.add(`${c}${row}`);
    }
  } else {
    put({ uid: boardUid, id: boardId, pos: [-bb.w / 2 - 24, 0, 6], turn: 90 });
  }

  // --- the breadboard's holes -------------------------------------------------------------------------------------
  const hole = (col: string, row: number): Spot => {
    used.add(`${col}${row}`);
    return { text: `hole ${col}${row}`, at: [rowX(bb, row), COL_Y[col], 0], dir: [0, 0, 1], net: `${COLS.indexOf(col) < 5 ? "L" : "R"}${row}`, kind: "hole" };
  };
  /** a free hole in a half-row: the outermost first, away from whatever sits in the middle */
  const inRow = (half: string): Spot => {
    const row = Number(half.slice(1));
    const free = (half[0] === "L" ? ["a", "b", "c", "d", "e"] : ["j", "i", "h", "g", "f"]).find((c) => !used.has(`${c}${row}`));
    if (!free) { full = true; return hole(half[0] === "L" ? "a" : "j", row); }
    return hole(free, row);
  };
  const rail = (id: RailId, x: number): Spot => {
    const xs = railXs(bb);
    const i = xs.map((v, k) => ({ v, k })).filter(({ k }) => !used.has(`${id}:${k}`)).sort((p, q) => Math.abs(p.v - x) - Math.abs(q.v - x))[0];
    if (!i) { full = true; return { text: RAIL_NAME[id], at: [xs[0], RAIL_Y[id], 0], dir: [0, 0, 1], net: `rail ${id}`, kind: "rail" }; }
    used.add(`${id}:${i.k}`);
    return { text: RAIL_NAME[id], at: [i.v, RAIL_Y[id], 0], dir: [0, 0, 1], net: `rail ${id}`, kind: "rail" };
  };
  let nextRow = seated ? 18 : 3;
  const freeRow = () => { const r = nextRow; nextRow += 2; if (r > bb.rows - 1) full = true; return Math.min(r, bb.rows); };

  // --- the modules, round the breadboard near the pins they go to ----------------------------------------------------
  const conns = report.conns.map((c) => ({ c, e: ends(c, project) }));
  const others = project.parts.filter((p) => p.uid !== boardUid && CAD[p.id] && conns.some(({ e, c }) => e?.a.uid === p.uid || e?.b.uid === p.uid || (p.id === "switch" && c.via === "on/off switch")));
  const boardPin = (pin: string): Vec => placeAt(CAD[boardId].pins[pin].at, byUid.get(boardUid)!);
  const wish = (uid: string): { x: number; up: number } => {
    const at: Vec[] = [];
    for (const { c, e } of conns) if (e && c.kind === "signal" && e.a.uid === uid && e.b.uid === boardUid) at.push(boardPin(e.b.pin));
    if (at.length) return { x: at.reduce((s, v) => s + v[0], 0) / at.length, up: at.reduce((s, v) => s + v[1], 0) };
    // a speaker sits by its player, everything on the power side by the supply
    const mate = conns.find(({ c, e }) => c.kind === "audio" && e?.a.uid === uid)?.e?.b.uid;
    if (mate) { const w = wish(mate); return { x: w.x + 1, up: w.up }; }
    const part = project.parts.find((p) => p.uid === uid)!;
    return { x: { boost5: 900, switch: 950 }[part.id] ?? 1000, up: 1 };
  };
  const foot = (id: string, turn: number) => {
    const { min, max } = CAD[id];
    const a = turned(min, turn), b = turned(max, turn);
    return { x0: Math.min(a[0], b[0]), x1: Math.max(a[0], b[0]), y0: Math.min(a[1], b[1]), y1: Math.max(a[1], b[1]), z0: min[2], z1: max[2] };
  };
  /** the quarter turn that brings the pins it uses nearest the breadboard */
  const turnFor = (uid: string, id: string, up: boolean) => {
    const mine = conns.flatMap(({ e }) => (e ? [e.a, e.b] : [])).filter((x) => x.uid === uid).map((x) => x.cad);
    const pins = mine.length ? mine : Object.values(CAD[id].pins);
    const c = [0, 1].map((k) => pins.reduce((s, p) => s + p.at[k] + p.dir[k] * 12, 0) / pins.length);
    const score = (t: number) => turned([c[0], c[1], 0], t)[1] * (up ? -1 : 1);
    return [0, 90, 180, 270].reduce((best, t) => (score(t) > score(best) + 0.5 ? t : best), 0);
  };
  const wants = others.map((p) => ({ p, w: wish(p.uid) })).sort((a, b) => a.w.x - b.w.x);
  const side: Record<"up" | "down", { p: (typeof others)[number]; f: ReturnType<typeof foot>; turn: number; x: number }[]> = { up: [], down: [] };
  const width = { up: 0, down: 0 };
  for (const { p, w } of wants) {
    let up = w.up >= 0;
    if (width[up ? "up" : "down"] > width[up ? "down" : "up"] + 45) up = !up;
    const s = up ? "up" : "down";
    const turn = turnFor(p.uid, p.id, up);
    const f = foot(p.id, turn);
    side[s].push({ p, f, turn, x: w.x });
    width[s] += f.x1 - f.x0 + 12;
  }
  for (const s of ["up", "down"] as const) {
    const total = width[s] - 12;
    const middle = seated ? 0 : -14;
    let x = middle - total / 2;
    for (const { p, f, turn } of side[s]) {
      const y = s === "up" ? bb.h / 2 + 24 - f.y0 : -bb.h / 2 - 24 - f.y1;
      // they float clear of the desk, so the pins underneath can be seen
      put({ uid: p.uid, id: p.id, pos: [x - f.x0, y, 6 - f.z0], turn });
      x += f.x1 - f.x0 + 12;
    }
  }

  // --- the wires ------------------------------------------------------------------------------------------------------
  const label = (uid: string) => { const p = project.parts.find((q) => q.uid === uid); return p ? short(BY_ID[p.id]) : ""; };
  const onPart = (e: End): Spot => {
    const pl = byUid.get(e.uid)!;
    return { text: `${pinName(e.cad.join, e.pin)} on the ${label(e.uid)}`, at: placeAt(e.cad.at, pl), dir: turned(e.cad.dir, pl.turn), net: `${e.uid}.${e.pin}`, kind: e.cad.join };
  };
  /** where a wire for this board pin goes: a rail for power, the pin's own row when the board is seated, else the pin */
  const toBoard = (e: End, kind: string, x: number): Spot => {
    if (kind === "5v" || kind === "batt") return rail("5V", x);
    if (kind === "gnd") return rail("GND", x);
    if (kind === "3v3") return rail("3V3", x);
    return seated ? inRow(rowOf[e.pin]) : onPart(e);
  };
  const sw = project.parts.find((p) => p.id === "switch");
  const swSpot = (pin: string): Spot | null => (sw && byUid.has(sw.uid) ? onPart({ uid: sw.uid, part: "switch", pin, cad: CAD.switch.pins[pin] }) : null);

  const wires: BenchMove[] = wireList(report).map((w, i) => {
    const { c, e } = conns[i];
    const move: BenchMove = { n: w.n, runs: [], about: [] };
    if (!e) return move;
    move.about = [e.a.uid, e.b.uid];
    const a = onPart(e.a);
    const wire = (p: Spot, q: Spot) => move.runs.push({ kind: "wire", a: p, b: q, colour: w.colour });
    const resistor = (p: Spot, q: Spot, ohms: number) => move.runs.push({ kind: "resistor", a: p, b: q, ohms });
    const target = () => (e.b.uid === boardUid ? toBoard(e.b, c.kind, a.at[0]) : onPart(e.b));
    if (c.via === "on/off switch") {
      const s1 = swSpot("1"), s2 = swSpot("2");
      if (s1 && s2) { wire(a, s1); wire(s2, target()); move.about.push(sw!.uid); return move; }
      wire(a, target());
    } else if (c.via?.startsWith("divider")) {
      // ECHO – 1 kΩ – (pin) – 2 kΩ – ground
      const r = freeRow(), r2 = freeRow();
      wire(a, hole("a", r));
      resistor(hole("d", r), hole("g", r), 1000);
      wire(hole("j", r), target());
      move.runs.push({ kind: "wire", a: hole("h", r), b: hole("h", r2), colour: w.colour });
      resistor(hole("g", r2), hole("d", r2), 2000);
      move.runs.push({ kind: "wire", a: hole("a", r2), b: rail("GND", rowX(bb, r2)), colour: "black" });
    } else if (c.via?.startsWith("10 kΩ")) {
      const r = freeRow();
      wire(a, hole("a", r));
      wire(hole("b", r), target());
      resistor(hole("d", r), hole("g", r), 10000);
      move.runs.push({ kind: "wire", a: hole("j", r), b: rail("GND", rowX(bb, r)), colour: "black" });
    } else if (c.via) {
      const ohms = parseFloat(c.via) * (c.via.includes("kΩ") ? 1000 : 1);
      const r = freeRow();
      // the end nearest the module comes in on its own side
      const near = a.at[1] > 0;
      wire(a, hole(near ? "j" : "a", r));
      resistor(hole(near ? "g" : "d", r), hole(near ? "d" : "g", r), ohms);
      wire(hole(near ? "a" : "j", r), target());
    } else wire(a, target());
    return move;
  });

  // --- first: seat the board and bring its power out to the rails --------------------------------------------------------
  const prep: BenchMove[] = [{ n: 0, prep: seated ? "seat" : "stand", runs: [], about: [boardUid] }];
  const kinds = new Set(report.conns.filter((c) => c.b === boardUid).map((c) => c.kind));
  const link = (id: RailId, pin: string, colour: string) => {
    const cad = CAD[boardId].pins[pin];
    const e: End = { uid: boardUid, part: boardId, pin, cad };
    const from = seated ? inRow(rowOf[pin]) : onPart(e);
    prep.push({ n: 0, prep: id, runs: [{ kind: "wire", a: from, b: rail(id, placeAt(cad.at, byUid.get(boardUid)!)[0]), colour }], about: [boardUid] });
  };
  if (kinds.has("5v") || kinds.has("batt")) link("5V", boardId === "esp32" ? "VIN" : "5V", "red");
  if (kinds.has("gnd")) link("GND", "GND", "black");
  if (kinds.has("3v3")) link("3V3", "3V3", "orange");
  if (project.parts.some((p) => ["servo", "pump", "strip", "ring"].includes(p.id)) && (kinds.has("5v") || kinds.has("batt"))) {
    const p = rail("5V", bb.w / 2), m = rail("GND", p.at[0]);
    prep.push({ n: 0, prep: "capacitor", runs: [{ kind: "capacitor", a: p, b: m }], about: [] });
  }
  if (full) return null;

  const all = [...parts.map((p) => ({ f: foot(p.id, p.turn), p }))];
  return {
    bb, parts, prep, wires, rowOf, seated,
    size: {
      x0: Math.min(-bb.w / 2, ...all.map(({ f, p }) => f.x0 + p.pos[0])), x1: Math.max(bb.w / 2, ...all.map(({ f, p }) => f.x1 + p.pos[0])),
      y0: Math.min(-bb.h / 2, ...all.map(({ f, p }) => f.y0 + p.pos[1])), y1: Math.max(bb.h / 2, ...all.map(({ f, p }) => f.y1 + p.pos[1])),
      top: Math.max(...all.map(({ f, p }) => f.z1 + p.pos[2])),
    },
  };
}

const JOIN_TEXT: Record<Join, string> = {
  pin: "the pin marked", solder: "the pad marked", lead: "the wire", leg: "leg", plug: "the plug's",
};
/** The place on a part, in words; some legs are already called "leg 1". */
const pinName = (join: Join, pin: string) => (join === "leg" && pin.startsWith("leg ") ? pin : `${JOIN_TEXT[join]} ${pin}`);
