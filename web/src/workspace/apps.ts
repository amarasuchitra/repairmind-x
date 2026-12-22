/** The tools that open as panels inside the one assistant screen, and the old page addresses that lead to them. */
export const APPS = ["repair_call", "design_lab", "builder", "redesign", "inspection", "library", "reminders"] as const;
export type AppId = (typeof APPS)[number] | "demo";

/**
 * Tools with a place of their own: a row in the side menu under Search, and a shortcut on the home window.
 * The rest stay under "All tools". Add an id here to give a tool that place.
 */
export const NAV: AppId[] = ["reminders"];

export const isApp = (s: string): s is AppId => (APPS as readonly string[]).includes(s) || s === "demo";

/** Old addresses (#lab, #build...) still work: they open the assistant with that tool beside it. */
export function appFromHash(hash: string): AppId | null {
  const h = hash.replace(/^#/, "");
  const map: Record<string, AppId> = {
    lab: "design_lab", build: "builder", redesign: "redesign", inspect: "inspection", library: "library", reminders: "reminders",
    call: "repair_call", "repair-call": "repair_call",
  };
  if (h.startsWith("demo")) return "demo";
  return map[h] ?? null;
}

/** The scrolling start page, which explains the app. Every other address opens the assistant. */
export const isTourHash = (hash: string): boolean => hash === "#tour";

/** Addresses that go straight to the assistant, without the intro. */
export function isWorkspaceHash(hash: string): boolean {
  const h = hash.replace(/^#/, "");
  return h === "assistant" || h === "make" || appFromHash(hash) !== null;
}
