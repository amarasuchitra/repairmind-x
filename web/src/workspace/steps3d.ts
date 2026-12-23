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
  /** getting the breadboard ready, before the first wire; or which part goes in the case; or, in the test step, which behaviour is being tried. 1-based */
  sub?: number;
}

/** How many moves come before the first wire, and how many behaviours there are to try at the end. */
export interface Extra { prep: number; tries: number; /** moves to put it in its case */ fit?: number }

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
        const by = (uid: string | undefined, name: string) => pieces.find((p) => p.uid && p.uid === uid) ?? pieceFor(pieces, name);
        return { a: by(c.a, c.from), b: by(c.b, c.to) };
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

/** Every stop on the way through the build, in order. */
export function moves(report: Report, extra: Extra = { prep: 0, tries: 0 }): BuildMove[] {
  return report.steps.flatMap((s, i): BuildMove[] => {
    const step = i + 1;
    if (s.kind === "wire") return [
      ...Array.from({ length: extra.prep }, (_, k) => ({ step, wire: 0, sub: k + 1 })),
      ...report.conns.map((_, k) => ({ step, wire: k + 1 })),
    ];
    if (s.kind === "fit" && extra.fit) return Array.from({ length: extra.fit }, (_, k) => ({ step, wire: 0, sub: k + 1 }));
    if (s.kind === "test") return [...Array.from({ length: extra.tries }, (_, k) => ({ step, wire: 0, sub: k + 1 })), { step, wire: 0 }];
    return [{ step, wire: 0 }];
  });
}

/** One tap forward or back: getting ready, every wire, each behaviour, then on to the next step. */
export function move(report: Report, at: BuildMove, dir: 1 | -1, extra?: Extra): BuildMove {
  const all = moves(report, extra);
  const i = all.findIndex((m) => m.step === at.step && m.wire === at.wire && m.sub === at.sub);
  const here = i >= 0 ? i : all.findIndex((m) => m.step === at.step);
  return all[here + dir] ?? at;
}

/** Where a step begins. */
export const startOf = (report: Report, step: number, extra?: Extra): BuildMove => moves(report, extra).find((m) => m.step === step) ?? { step, wire: 0 };

/** Wire colours as light: black and brown would vanish on the dark hologram, so they glow grey and copper. */
export const GLOW: Record<string, string> = {
  red: "#ff5a5a", black: "#aab6cc", orange: "#ff9d3c", white: "#ffffff", yellow: "#ffe066", green: "#5df08a",
  blue: "#5a9bff", purple: "#c08bff", grey: "#c3cbd8", brown: "#d08a55",
};
