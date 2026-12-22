/**
 * Chats and the projects that hold them, as in Claude: a chat can stand on its own or live in a project, and a project
 * is for building, repairing or checking what a factory makes. Plain list operations, so the tests run them in Node.
 */
import type { SessionView } from "../types.ts";
import { generalModel } from "../hologram/devices.ts";

export type ProjectKind = "build" | "repair" | "inspect";
export const KINDS: ProjectKind[] = ["build", "repair", "inspect"];

export interface ProjectMeta { id: string; kind: ProjectKind; name: string; at: number }
export interface ChatMeta { id: string; title: string; at: number; project?: string }

/** Chats outside projects kept in Recents; a project's chats are never dropped to make room. */
export const LOOSE_KEPT = 40;

export const newId = (p: "c" | "p") => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const list = <T,>(raw: string | null, ok: (x: T) => boolean): T[] => {
  try { const x = raw ? JSON.parse(raw) : []; return Array.isArray(x) ? x.filter((c) => c && ok(c)) : []; } catch { return []; }
};
export const parseChats = (raw: string | null) => list<ChatMeta>(raw, (c) => typeof c.id === "string" && typeof c.title === "string");
export const parseProjects = (raw: string | null) =>
  list<ProjectMeta>(raw, (p) => typeof p.id === "string" && typeof p.name === "string" && KINDS.includes(p.kind));

/** Bring a chat to the top, adding it if it's new. A title once given stays. */
export function touch(chats: ChatMeta[], id: string, words: string, untitled: string, project: string | null, at: number): ChatMeta[] {
  const have = chats.find((c) => c.id === id);
  const title = have?.title && have.title !== untitled ? have.title : words.replace(/\s+/g, " ").trim().slice(0, 60) || untitled;
  const chat: ChatMeta = { id, title, at, ...(have?.project ?? project ? { project: have?.project ?? project! } : {}) };
  let loose = 0;
  return [chat, ...chats.filter((c) => c.id !== id)].filter((c) => c.project || ++loose <= LOOSE_KEPT);
}

/** The name for a chat that was never typed in but holds work (a canvas or a repair), or "" when there's nothing to keep. */
export function heldWork(snap: Record<string, string | null>, keys: { project: string; repair: string }): string {
  const get = (k: string) => { try { return JSON.parse(snap[k] ?? "null"); } catch { return null; } };
  const p = get(keys.project), r = get(keys.repair);
  if (Array.isArray(p?.parts) && p.parts.length) return String(p.name || p.product?.name || "Build");
  return typeof r?.device === "string" ? r.device : "";
}

export const chatsIn = (chats: ChatMeta[], project: string) => chats.filter((c) => c.project === project);

/** A repair kept with its chat: the device and the steps the mechanic gave, so its hologram is still there afterwards. */
export interface Repair { device: string; diagnosis: string; steps: { id: string; text: string; done?: boolean }[]; pro: boolean }

export function parseRepair(raw: string | null): Repair | null {
  try {
    const r = raw ? JSON.parse(raw) : null;
    if (!r || typeof r.device !== "string" || !r.device) return null;
    const steps = Array.isArray(r.steps) ? r.steps.filter((s: { text?: unknown }) => s && typeof s.text === "string") : [];
    return { device: r.device, diagnosis: String(r.diagnosis ?? ""), steps, pro: !!r.pro };
  } catch { return null; }
}

/** The assistant's steps, given as one sentence, a list, or a list written as text. */
export function stepList(raw: string): string[] {
  let list: unknown = null;
  try { list = JSON.parse(raw); } catch { /* plain words */ }
  return (Array.isArray(list) ? list.map(String) : raw.split(/\n+/)).map((s) => s.replace(/^\s*(?:\d+[.)]|-)\s+/, "").trim().slice(0, 600)).filter(Boolean).slice(0, 20);
}

/**
 * Show steps from the conversation on the device's hologram. The same device keeps the steps it had, so Back still
 * works; the first of the new ones becomes the current step, also when it was shown before.
 */
export function showSteps(have: Repair | null, device: string, steps: string[]): Repair {
  const same = !!have && !have.pro && (have.device.toLowerCase() === device.toLowerCase()
    || (!!generalModel(device).family && generalModel(device).family === generalModel(have.device).family));
  const all = same ? have.steps.map((s) => s.text) : [];
  const key = (s: string) => s.toLowerCase().replace(/\W+/g, " ").trim();
  for (const s of steps) if (!all.some((x) => key(x) === key(s))) all.push(s);
  const at = steps.length ? all.findIndex((x) => key(x) === key(steps[0])) : all.length;
  return { device: same ? have.device : device, diagnosis: same ? have.diagnosis : "", pro: false,
    steps: all.map((text, i) => ({ id: `g${i + 1}`, text, done: i < at })) };
}

/**
 * The steps the hologram may act out: only ones the mechanic has given. One that can't be undone and still waits
 * for a spoken yes isn't drawn, so the picture never runs ahead of the safety checks.
 */
export function givenSteps(view: SessionView | null): Repair["steps"] {
  return (view?.steps ?? []).filter((s) => s.status === "active" || s.status === "done" || s.status === "failed")
    .map((s) => ({ id: s.id, text: s.text, done: s.status === "done" }));
}

/** Nothing is drawn for a job that belongs to a professional, or while there's a danger to step away from. */
export const mayShow = (view: SessionView | null): boolean =>
  !!view?.device && view.risk_level !== "red" && !view.hazard && !view.escalated;

/** The device by make and kind: "Hero Sprint" alone wouldn't say that it's a bicycle. */
export const deviceName = (view: SessionView): string => {
  const kind = view.device_type ?? "";
  return !kind || view.device.toLowerCase().includes(kind.toLowerCase()) ? view.device : `${view.device} ${kind}`;
};

/** What to keep from the live call. A job for a professional keeps no steps. */
export function repairFrom(view: SessionView): Repair | null {
  if (!view.device) return null;
  const ok = mayShow(view);
  return { device: deviceName(view), diagnosis: ok ? view.diagnosis : "", steps: ok ? givenSteps(view) : [], pro: !ok };
}
