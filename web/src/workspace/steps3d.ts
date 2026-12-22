/**
 * The build steps acted out on the exploded 3D view: which pieces a step is about, what moves, and, for the wiring
 * step, one wire at a time. Plain data over the checker's report, so the hologram can only show the real design.
 */
import type { Report, StepKind } from "../build/engine.ts";
import type { Piece } from "./explode.ts";
import { wireList, type Wire } from "./precision.ts";

export interface BuildMove {
  /** the step this belongs to, 1-based */
  step: number;
  /** the wire within the wiring step, 1-based, or 0 */
  wire: number;
}

export interface BuildStage {
  kind: StepKind;
  /** pieces that glow; the rest fade back */
  active: string[];
  /** how the pieces sit: pulled apart, going together over and over, or together */
  pose: "apart" | "assemble" | "together";
  /** pieces that lift off on their own (opening the case) */
  lift: string[];
  /** wires already in place in this step, and the one to fit now (last) */
  wires: { from: string; to: string; colour: string; now: boolean }[];
  wire: Wire | null;
  wireCount: number;
  /** the board is plugged into the computer in this step */
  usb: string | null;
}

const words = (s: string) => s.toLowerCase().replace(/\W+/g, " ").trim();

/** The piece a wire end belongs to. Wire ends are named the way the labels are, so the names match exactly or not at all. */
function pieceFor(pieces: Piece[], name: string): Piece | undefined {
  const n = words(name);
  return pieces.find((p) => p.id && words(p.label) === n) ?? (n === "5 v booster" ? pieces.find((p) => p.id === "boost5") : undefined);
}

export function buildStage(report: Report, pieces: Piece[], at: BuildMove): BuildStage | null {
  const step = report.steps[at.step - 1];
  if (!step) return null;
  const parts = pieces.filter((p) => p.id);
  const keys = (ids: string[]) => parts.filter((p) => ids.includes(p.id!)).map((p) => p.key);
  const board = report.board ? keys([report.board.id]) : [];
  const base: BuildStage = { kind: step.kind, active: [], pose: "apart", lift: [], wires: [], wire: null, wireCount: 0, usb: null };
  switch (step.kind) {
    case "open": return { ...base, active: ["top"], lift: ["top"], pose: "together" };
    case "code": return { ...base, active: board, usb: board[0] ?? null };
    case "booster": return { ...base, active: keys(["boost5", ...(report.source ? [report.source.id] : [])]) };
    case "voice": return { ...base, active: keys(["player"]) };
    case "fit": return { ...base, active: pieces.map((p) => p.key), pose: "assemble" };
    case "test": return { ...base, active: pieces.map((p) => p.key), pose: "together" };
    case "wire": {
      const all = wireList(report);
      const n = Math.min(Math.max(1, at.wire || 1), all.length);
      const ends = (w: Wire) => {
        const c = report.conns[w.n - 1];
        return { a: pieceFor(pieces, c.from), b: pieceFor(pieces, c.to) };
      };
      const wires: BuildStage["wires"] = [];
      for (const w of all.slice(0, n)) {
        const { a, b } = ends(w);
        if (a && b) wires.push({ from: a.key, to: b.key, colour: w.colour, now: w.n === n });
      }
      const { a, b } = ends(all[n - 1]);
      return { ...base, active: [a?.key, b?.key].filter((k): k is string => !!k), wires, wire: all[n - 1], wireCount: all.length };
    }
  }
}

/** One tap forward or back: through every wire of the wiring step, then on to the next step. */
export function move(report: Report, at: BuildMove, dir: 1 | -1): BuildMove {
  const total = report.steps.length;
  const wires = report.conns.length;
  const isWire = (n: number) => report.steps[n - 1]?.kind === "wire";
  if (isWire(at.step)) {
    const w = (at.wire || 1) + dir;
    if (w >= 1 && w <= wires) return { step: at.step, wire: w };
  }
  const step = at.step + dir;
  if (step < 1 || step > total) return at;
  return { step, wire: isWire(step) ? (dir > 0 ? 1 : wires) : 0 };
}

/** Wire colours as light: black and brown would vanish on the dark hologram, so they glow grey and copper. */
export const GLOW: Record<string, string> = {
  red: "#ff5a5a", black: "#aab6cc", orange: "#ff9d3c", white: "#ffffff", yellow: "#ffe066", green: "#5df08a",
  blue: "#5a9bff", purple: "#c08bff", grey: "#c3cbd8", brown: "#d08a55",
};
