/**
 * Repair steps acted out on a 3D model of the device. The mechanic's steps are plain sentences; this works out,
 * from the words alone, which parts a step touches and how they move, so every step gets a picture straight away
 * without waiting for another AI answer. It never adds or changes a step: it only draws the ones it is given.
 */

export type Shape = "box" | "cylinder" | "sphere" | "torus";
export type Vec = [number, number, number];

export interface HoloPart {
  name: string;
  label: string;
  shape: Shape;
  /** box: w, h, d. cylinder: top width, bottom width, length. sphere: width. torus: width, tube. */
  size: number[];
  position: Vec;
  rotation: Vec;
  /** the way it comes off the device, as a distance */
  out: Vec;
  /** other words people use for it */
  aliases: string[];
  /** what it looks like, when its name doesn't say (see detail.ts) */
  look?: string;
  /** several of the same, like four screws: where each sits from the part's position, in the part's own frame */
  copies?: Vec[];
}

export interface HoloModel {
  name: string;
  /** a ready-made general shape, or one modelled for this device; never the maker's own drawing */
  source: "general" | "modelled";
  parts: HoloPart[];
}

export type Act = "off" | "on" | "turn" | "press" | "clean" | "look";
export interface PartAct { name: string; act: Act }
export interface StepScene {
  /** parts that move or are worked on in this step */
  acts: PartAct[];
  /** parts named in the step that stay put (where something goes, or comes from) */
  near: string[];
  /** parts already off after the steps before this one */
  gone: string[];
}

const VERBS: [Act, RegExp][] = [
  // "on" comes first: "put back" and "plug in" would otherwise read as something else
  ["on", /\b(re-?fit|re-?install|re-?place|re-?connect|re-?attach|re-?insert|re-?assemble|put (?:\w+ ){0,4}back|put (?:\w+ ){0,4}on|insert|install|attach|connect|plug (?:\w+ ){0,3}(?:back )?in|clip (?:\w+ ){0,3}(?:on|in|back)|fit|loop|close|slide (?:\w+ ){0,3}(?:on|in|back)|push (?:\w+ ){0,3}(?:in|back|on)|screw (?:\w+ ){0,3}(?:in|back|on)|seat|pull (?:\w+ ){0,3}over)\b/],
  ["turn", /\b(tighten|loosen|turn|rotate|spin|twist)\b/],
  ["off", /\b(remove|lift|take|unscrew|undo|unclip|unhook|detach|disconnect|unplug|pull|pry|prise|slide|open|pop|release|extract|peel|separate)\b/],
  ["clean", /\b(clean|wipe|brush|dust|vacuum|blow|scrub|dry)\b/],
  ["press", /\b(press|hold|push|tap|reset)\b/],
  ["look", /\b(check|look|inspect|measure|test|see|watch|listen|probe|show|find)\b/],
];

const STOP = new Set(["the", "a", "an", "of"]);
const norm = (s: string) => s.toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const single = (w: string) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);
const plain = (s: string) => norm(s).split(" ").map(single).join(" ");

/** Parts named in some words, in the order they appear. "sub-platter" is not also a mention of "platter". */
export function mentions(text: string, parts: HoloPart[]): { name: string; at: number }[] {
  const t = ` ${plain(text)} `;
  const found: { name: string; at: number; end: number }[] = [];
  for (const p of parts) {
    for (const w of [p.name.replace(/_/g, " "), p.label, ...p.aliases]) {
      const key = plain(w).split(" ").filter((x) => !STOP.has(x)).join(" ");
      if (key.length < 3) continue;
      for (let i = t.indexOf(` ${key} `); i >= 0; i = t.indexOf(` ${key} `, i + 1)) found.push({ name: p.name, at: i, end: i + key.length });
    }
  }
  const kept = found.filter((f) => !found.some((g) => g !== f && g.at <= f.at && g.end >= f.end && g.end - g.at > f.end - f.at));
  const out: { name: string; at: number }[] = [];
  for (const f of kept.sort((a, b) => a.at - b.at)) if (!out.some((o) => o.name === f.name)) out.push({ name: f.name, at: f.at });
  return out;
}

/** "Take the mat off, then lift the platter" is two moves: split a step into its separate instructions. */
export const clauses = (text: string) =>
  text.split(/[.;:]\s+|,\s*(?:and\s+)?then\s+|\s+then\s+|,\s+(?:and\s+)?|\s+and\s+(?=(?:lift|remove|take|put|set|pull|slide|turn|wipe|clean|check|refit|undo|unscrew|unplug|disconnect|press|tighten|loosen|open|close|plug|look|dry|pry|prise|unclip|unhook|detach|connect|reconnect|insert|install|attach|loop|fit|seat|screw|pop|peel|open|brush|rotate|hold|replace|swap)\b)|\s+(?=(?:without|but)\b)/i)
    .map((c) => c.trim()).filter(Boolean);

/** "Don't pull the cable" must never be drawn as pulling the cable. */
const NOT = /\b(dont|do not|never|without|avoid|not to|careful)\b/;

function actOf(clause: string): { act: Act; at: number } | null {
  const c = plain(clause);
  if (NOT.test(c)) return null;
  let best: { act: Act; at: number } | null = null;
  for (const [act, re] of VERBS) {
    const m = re.exec(c);
    if (m && (!best || m.index < best.at)) best = { act, at: m.index };
  }
  return best;
}

export function readStep(text: string, parts: HoloPart[]): Omit<StepScene, "gone"> {
  const acts = new Map<string, Act>();
  const near = new Set<string>();
  for (const c of clauses(text)) {
    const named = mentions(c, parts);
    if (!named.length) continue;
    const verb = actOf(c);
    // the first part after the verb is the one being handled; the others say where
    // "pull it over the pulley": the part from before is still the one moving, and the pulley is where it goes
    const it = / (it|them) /.exec(` ${plain(c)} `);
    const same = acts.size > 0 && verb && it && it.index >= verb.at && it.index < named[0].at;
    const first = same ? null : verb ? (named.find((x) => x.at >= verb.at) ?? named[0]).name : null;
    if (verb && first && !acts.has(first)) acts.set(first, verb.act);
    for (const x of named) if (x.name !== first) near.add(x.name);
  }
  for (const k of acts.keys()) near.delete(k);
  return { acts: [...acts].map(([name, act]) => ({ name, act })), near: [...near] };
}

/** The scene for step n (1-based): what moves now, and what the earlier steps have already taken off. */
export function stepScene(steps: { text: string }[], n: number, parts: HoloPart[]): StepScene {
  const gone = new Set<string>();
  for (const s of steps.slice(0, Math.max(0, n - 1))) {
    for (const a of readStep(s.text, parts).acts) {
      if (a.act === "off") gone.add(a.name);
      else if (a.act === "on") gone.delete(a.name);
    }
  }
  const now = steps[n - 1] ? readStep(steps[n - 1].text, parts) : { acts: [], near: [] };
  return { ...now, gone: [...gone].filter((g) => !now.acts.some((a) => a.name === g)) };
}

/** How far a part is along its way off, 0 to 1, a fraction k through the step's loop. */
export function travel(act: Act | null, gone: boolean, k: number): number {
  if (act === "off") return k;
  if (act === "on") return 1 - k;
  if (act === "press") return -0.12 * Math.sin(k * Math.PI);
  return gone ? 1 : 0;
}

/** Keep a model from the server only if it can be drawn. */
export function cleanModel(x: unknown): HoloModel | null {
  const m = x as HoloModel;
  if (!m || !Array.isArray(m.parts)) return null;
  const nums = (a: unknown, min: number) => Array.isArray(a) && a.length >= min && a.every((v) => Number.isFinite(v));
  const parts = m.parts.filter((p) => p && typeof p.name === "string" && ["box", "cylinder", "sphere", "torus"].includes(p.shape)
    && nums(p.size, 1) && p.size.every((v) => v > 0) && nums(p.position, 3) && nums(p.rotation, 3) && nums(p.out, 3))
    .map((p) => ({ ...p, label: p.label || p.name.replace(/_/g, " "), aliases: Array.isArray(p.aliases) ? p.aliases : [], copies: undefined }));
  return parts.length >= 2 ? { name: String(m.name ?? ""), source: "modelled", parts } : null;
}
