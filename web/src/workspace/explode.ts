/**
 * The exploded view in the middle of the workspace: where each piece of the product sits when it is pulled apart,
 * and where its label goes. Plain maths over the project and its body, so the page and the tests agree.
 *
 * Units are millimetres in the shell's own frame: the outline lies in x (width) and y (height), depth is z. The
 * view turns the whole thing so z points up, which stacks the pieces like a parts diagram: the top half of the
 * shell, then the electronics on their own levels, then the bottom half.
 */

import { BY_ID } from "../build/parts.ts";
import { short } from "../build/engine.ts";
import type { Project } from "../build/project.ts";
import { CAD } from "../cad/parts.gen.ts";
import { layout, type Layout } from "../cad/layout.ts";
import { PRESETS, type ShellSpec } from "../sim/shell.ts";

export type PieceKind = "shellTop" | "shellBottom" | "board" | "speaker" | "ring" | "led" | "battery" | "motor" | "module";

export interface Piece {
  key: string;
  /** what the label says */
  label: string;
  kind: PieceKind;
  /** the catalogue id, for parts */
  id?: string;
  /** where it sits when the product is put together */
  home: [number, number, number];
  /** where it sits when pulled fully apart */
  apart: [number, number, number];
  size: [number, number, number];
  /** which side its label goes: -1 left, 1 right */
  side: -1 | 1;
  uid?: string;
  /** how it is turned in the case, degrees about z, and whether it faces the back */
  turn?: number;
  flip?: boolean;
  /** it doesn't go in the case: "out" lives outside on a cable, "left" had no room */
  away?: "out" | "left";
}

const KIND: Record<string, PieceKind> = {
  esp32: "board", nano: "board", player: "board", amp: "board", mic: "board", touch: "board", oled: "board",
  temp: "board", motion6: "board", relay: "board", boost5: "board", soundsensor: "board",
  speaker: "speaker", buzzer: "speaker",
  ring: "ring", led: "led", strip: "led",
  aa3: "battery", aa4nimh: "battery", lipo: "battery",
  servo: "motor", vibe: "motor", pump: "motor",
};

export const kindOf = (id: string): PieceKind => KIND[id] ?? "module";

/** How the pieces sit, together and apart, for this project in this body. */
export function explode(project: Project, spec: ShellSpec, shapeName = "", plan: Layout = layout(project, spec)): { pieces: Piece[]; span: number; radius: number; top: number; bottom: number } {
  const parts = project.parts.filter((p) => BY_ID[p.id] && p.id !== "switch");
  const radius = Math.max(spec.width, spec.height) / 2;
  const d = spec.depth;
  const n = parts.length;
  const gap = Math.max(16, d * 0.55);
  // the electronics stack up from just above the bottom half, one level each, biggest at the bottom
  const order = parts.map((p, i) => ({ i, area: BY_ID[p.id].size[0] * BY_ID[p.id].size[1] })).sort((a, b) => b.area - a.area);
  const level = new Map(order.map((o, k) => [o.i, k]));
  const bottomZ = -d * 0.9 - gap * 0.4;
  const firstZ = bottomZ + d * 0.5 + gap * 0.6;
  const topZ = firstZ + Math.max(0, n - 1) * gap + d * 0.5 + gap * 0.9;
  const shape = shapeName || "Shell";

  const pieces: Piece[] = [
    { key: "top", label: `${shape} top`, kind: "shellTop", home: [0, 0, 0], apart: [0, 0, topZ], size: [spec.width, spec.height, d / 2], side: -1 },
  ];
  let beside = radius + 14;
  parts.forEach((q, i) => {
    const part = BY_ID[q.id], m = plan.mounts.find((x) => x.uid === q.uid), cad = CAD[q.id];
    const k = level.get(i) ?? i;
    let home: [number, number, number];
    if (m) home = m.pos;
    else {
      // outside the case, in a row beside it
      home = [beside - cad.min[0], 0, -d / 2 - cad.min[2]];
      beside += cad.max[0] - cad.min[0] + 8;
    }
    // pulled apart, every part also moves a little toward the middle so the stack reads as one column
    pieces.push({
      key: `p${i}`, uid: q.uid, label: short(part), kind: kindOf(q.id), id: q.id, home,
      apart: m ? [m.pos[0] * 0.35, m.pos[1] * 0.35, firstZ + k * gap] : [0, 0, firstZ + k * gap],
      size: [cad.max[0] - cad.min[0], cad.max[1] - cad.min[1], cad.max[2] - cad.min[2]],
      side: k % 2 === 0 ? 1 : -1, turn: m?.turn ?? 0, flip: m?.flip ?? false,
      ...(m ? {} : { away: plan.outside.includes(q.uid) ? "out" as const : "left" as const }),
    });
  });
  pieces.push({ key: "bottom", label: `${shape} bottom`, kind: "shellBottom", home: [0, 0, 0], apart: [0, 0, bottomZ], size: [spec.width, spec.height, d / 2], side: 1 });
  return { pieces, span: Math.max(spec.width, spec.height, topZ - bottomZ), radius, top: topZ, bottom: bottomZ };
}

/** Somewhere between together (0) and apart (1). */
export function at(p: Piece, k: number): [number, number, number] {
  const e = Math.min(1, Math.max(0, k));
  return [0, 1, 2].map((j) => p.home[j] + (p.apart[j] - p.home[j]) * e) as [number, number, number];
}

/** The body's shape, as words for the labels. */
export function shapeLabel(source: string): string {
  const p = PRESETS.find((x) => x.id === source);
  if (!p) return source === "photo" ? "Body" : "Shell";
  return p.id === "box" ? "Case" : p.name.split(" ")[0];
}

/**
 * Shown before anyone has a project of their own, marked as an example: a star that glows and plays a lullaby
 * when touched. Real parts from the catalogue, so the checks and the build steps are the real ones.
 */
export const SAMPLE: Project = {
  v: 1,
  name: "Glowing star toy",
  mode: "new",
  goal: "A star night light that glows and plays a lullaby when a child touches it",
  product: { what: "a star night light toy", does: "", forKids: true, power: "battery", inner: null },
  parts: ["nano", "ring", "speaker", "player", "touch", "usb"].map((id, i) => ({ uid: `sample${i}`, id, x: 0.15 + (i % 3) * 0.3, y: i < 3 ? 0.3 : 0.7 })),
  rules: [
    { id: "s1", when: "touch", then: "light", color: "#ffc94a" },
    { id: "s2", when: "touch", then: "say", text: "lullaby" },
  ],
};

export const SAMPLE_BODY: { spec: ShellSpec; source: string; keep: boolean; squeeze: number } = {
  spec: { outline: PRESETS.find((p) => p.id === "star")!.make(), width: 170, height: 165, depth: 50, round: 12, wall: 2.4, material: "petg" },
  source: "star", keep: true, squeeze: 100,
};
