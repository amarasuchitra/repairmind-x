/** Tasks and reminders as the page sees them. The server keeps them and works out the times; this only sorts and words them. */
export type Repeat = "" | "day" | "weekday" | "week" | "month" | "year";
export interface Reminder {
  id: string; text: string; about: string; repeat: Repeat; every: number;
  /** seconds since 1970, or null for a task without a time */
  due: number | null;
  done: number | null;
  /** the due time whose card was put away */
  seen: number | null;
}
export interface Saved { now: number; popups: boolean; popup_problem: string; items: Reminder[] }

export const ringing = (items: Reminder[], now: number) => items.filter((r) => !r.done && r.due !== null && r.due <= now && r.seen !== r.due);

export function groups(items: Reminder[], now: number) {
  const open = items.filter((r) => !r.done);
  return {
    due: open.filter((r) => r.due !== null && r.due <= now),
    coming: open.filter((r) => r.due !== null && r.due > now),
    tasks: open.filter((r) => r.due === null),
    finished: items.filter((r) => r.done),
  };
}

/** What the repeat menu offers, and the words the server takes. */
export const REPEATS = {
  once: { repeat: "none", every: "1" }, day: { repeat: "daily", every: "1" }, weekday: { repeat: "weekdays", every: "1" },
  week: { repeat: "weekly", every: "1" }, month: { repeat: "monthly", every: "1" }, month3: { repeat: "monthly", every: "3" },
  year: { repeat: "yearly", every: "1" },
} as const;
export type RepeatChoice = keyof typeof REPEATS;

/** The menu entry a reminder has, or "keep" for one the assistant set that the menu can't show (every 2 weeks). */
export function choiceOf(r: Pick<Reminder, "repeat" | "every">): RepeatChoice | "keep" {
  if (!r.repeat) return "once";
  if (r.every === 1) return r.repeat;
  return r.repeat === "month" && r.every === 3 ? "month3" : "keep";
}

const two = (n: number) => String(n).padStart(2, "0");
/** A due time as a date-and-time field holds it, in local time. */
export function toField(due: number | null): string {
  if (due === null) return "";
  const d = new Date(due * 1000);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`;
}
export function fromField(v: string): { day?: string; time?: string } {
  const [day, time] = v.split("T");
  return day && time ? { day, time: time.slice(0, 5) } : {};
}

export function whenWords(due: number, now: number, lang: string): string {
  const d = new Date(due * 1000), n = new Date(now * 1000);
  const time = new Intl.DateTimeFormat(lang, { hour: "numeric", minute: "2-digit" }).format(d);
  const days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date(n).setHours(0, 0, 0, 0)) / 86_400_000);
  const day = Math.abs(days) <= 1 ? new Intl.RelativeTimeFormat(lang, { numeric: "auto" }).format(days, "day")
    : new Intl.DateTimeFormat(lang, { weekday: "short", day: "numeric", month: "short", ...(d.getFullYear() === n.getFullYear() ? {} : { year: "numeric" }) }).format(d);
  return `${day.charAt(0).toLocaleUpperCase(lang)}${day.slice(1)}, ${time}`;
}
