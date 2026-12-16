/**
 * "A check is running" status for the call screen.
 *
 * The agent sends {id, kind, busy} on rmx.busy when a slow check (reading the label, checking a step on
 * camera, the safety second opinion...) starts and ends. While one runs, the dock says what it is doing,
 * so a few seconds of quiet from the mechanic don't look like a frozen call.
 */

export type BusyKind = "label" | "look" | "check" | "point" | "diagram" | "detector" | "review" | "listen";

export const BUSY_KINDS: BusyKind[] = ["label", "look", "check", "point", "diagram", "detector", "review", "listen"];

/** A check that never reports back (agent restarted, message lost) stops showing after this long. */
export const BUSY_MAX_MS = 40_000;

/** The newest check that is still running, from every rmx.busy message so far (oldest first). */
export function activeBusy(texts: string[]): BusyKind | null {
  const running = new Map<string, BusyKind>();
  for (const text of texts) {
    let msg: { id?: unknown; kind?: unknown; busy?: unknown };
    try {
      msg = JSON.parse(text);
    } catch {
      continue; // partial stream
    }
    const id = String(msg.id ?? "");
    if (!id) continue;
    running.delete(id); // re-insert so the newest start is last
    if (msg.busy === true && BUSY_KINDS.includes(msg.kind as BusyKind)) running.set(id, msg.kind as BusyKind);
  }
  const kinds = [...running.values()];
  return kinds.length ? kinds[kinds.length - 1] : null;
}
