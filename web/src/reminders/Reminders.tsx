import { useCallback, useEffect, useRef, useState } from "react";
import "./reminders.css";
import { sound } from "../fx/sound.ts";
import { useI18n } from "../i18n";
import type { Key } from "../i18n/en";
import { REPEATS, choiceOf, fromField, groups, ringing, toField, whenWords, type Reminder, type RepeatChoice, type Saved } from "./reminders.ts";

const LOOK_EVERY = 10_000;
const onThisComputer = () => /^(localhost|127\.|\[::1\])/.test(location.hostname);

export interface ReminderList {
  saved: Saved | null;
  act: (action: string, args: Record<string, string>) => Promise<string>;
  testPopup: () => Promise<void>;
}

/** The saved reminders, looked at again every few seconds: the live calls and other tabs add to them too. */
export function useReminders(): ReminderList {
  const [saved, setSaved] = useState<Saved | null>(null);
  const asked = useRef(0); // an older answer must not replace a newer one
  const ask = useCallback(async <T extends Saved>(path: string, init?: RequestInit): Promise<T | null> => {
    const n = ++asked.current;
    try {
      const r = await fetch(`/api/reminders${path}`, init);
      if (!r.ok) return null;
      const data = (await r.json()) as T;
      if (n === asked.current) setSaved(data);
      return data;
    } catch { return null; }
  }, []);
  useEffect(() => {
    const look = () => void ask("");
    look();
    const id = window.setInterval(look, LOOK_EVERY);
    document.addEventListener("visibilitychange", look);
    return () => { window.clearInterval(id); document.removeEventListener("visibilitychange", look); };
  }, [ask]);

  const act = useCallback(async (action: string, args: Record<string, string>) => {
    const r = await ask<Saved & { text: string }>("/do", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, args }) });
    return r?.text ?? "Nothing was changed: the RepairMind server didn't answer.";
  }, [ask]);
  const testPopup = useCallback(async () => { await ask("/test-popup", { method: "POST" }); }, [ask]);
  return { saved, act, testPopup };
}

function useWords() {
  const { t, lang } = useI18n();
  return (r: Reminder, now: number) => {
    const c = choiceOf(r);
    const rep = c === "once" ? "" : c === "keep" ? t(`rm.every.${r.repeat}` as Key, { n: r.every }) : t(`rm.${c}` as Key);
    return [r.due !== null ? whenWords(r.due, now, lang) : "", rep, r.about].filter(Boolean).join(" · ");
  };
}

/** What has come due, over whatever is on screen, until it is done, put off or put away. */
export function DueCards({ list, open, onOpen }: { list: ReminderList; /** the panel already shows them */ open: boolean; onOpen: () => void }) {
  const { t } = useI18n();
  const words = useWords();
  const now = list.saved?.now ?? 0;
  const due = ringing(list.saved?.items ?? [], now);
  const key = due.map((r) => `${r.id}@${r.due}`).join();
  const rung = useRef(new Set<string>());
  const popups = !!list.saved?.popups && onThisComputer();
  useEffect(() => {
    const fresh = key.split(",").filter((k) => k && !rung.current.has(k));
    fresh.forEach((k) => rung.current.add(k));
    if (fresh.length && !popups) sound.lock(0); // the computer's own pop-up already makes a sound
  }, [key, popups]);
  if (!due.length || open) return null;
  return (
    <div className="rm-cards" role="alert">
      {due.slice(0, 3).map((r) => (
        <section key={r.id} className="rm-card">
          <button className="ws-icon rm-close" aria-label={t("rm.close")} title={t("rm.close")} onClick={() => void list.act("seen", { id: r.id })}>×</button>
          <span className="lab-kicker">{t("rm.due")}</span>
          <b>{r.text}</b>
          <small>{words(r, now)}</small>
          <div className="rm-buttons">
            <button className="lab-btn solid" onClick={() => void list.act("done", { id: r.id })}>{t("rm.done")}</button>
            <button className="lab-btn" onClick={() => void list.act("snooze", { id: r.id, in_minutes: "10" })}>{t("rm.snooze")}</button>
            <button className="lab-btn" onClick={() => void list.act("snooze", { id: r.id, day: "tomorrow" })}>{t("rm.tomorrow")}</button>
          </div>
        </section>
      ))}
      {due.length > 3 && <button className="rm-card rm-rest" onClick={onOpen}>+{due.length - 3} · {t("ws.app.reminders")}</button>}
    </div>
  );
}

function Form({ list, about, of, onClose }: { list: ReminderList; about: string; of?: Reminder; onClose?: () => void }) {
  const { t, auto } = useI18n();
  const [text, setText] = useState(of?.text ?? "");
  const [when, setWhen] = useState(toField(of?.due ?? null));
  const [repeat, setRepeat] = useState<RepeatChoice | "keep">(of ? choiceOf(of) : "once");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  async function save() {
    if (!text.trim() || busy) return;
    if (repeat !== "once" && !when) { setProblem(t("rm.needTime")); return; }
    const time = when && when !== toField(of?.due ?? null) ? fromField(when) : {};
    setBusy(true);
    const out = await list.act(of ? "change" : "add", { text, ...time, ...(repeat === "keep" ? {} : REPEATS[repeat]), ...(of ? { id: of.id } : { about }) });
    setBusy(false);
    if (!/^(Saved|Already saved|Changed)/.test(out)) { setProblem(out); return; }
    setProblem(""); setText(""); setWhen(""); setRepeat("once");
    onClose?.();
  }
  return (
    <form className="rm-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <input value={text} maxLength={300} placeholder={t("rm.what")} aria-label={t("rm.what")} autoFocus={!!of} onChange={(e) => setText(e.target.value)} />
      <div className="rm-row">
        <label>{t("rm.when")}<input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} /></label>
        <label>{t("rm.repeat")}
          <select value={repeat} onChange={(e) => setRepeat(e.target.value as RepeatChoice)}>
            {repeat === "keep" && of && <option value="keep">{t(`rm.every.${of.repeat}` as Key, { n: of.every })}</option>}
            {(Object.keys(REPEATS) as RepeatChoice[]).map((k) => <option key={k} value={k}>{t(`rm.${k}` as Key)}</option>)}
          </select>
        </label>
        <button className="lab-btn solid" disabled={!text.trim() || busy}>{of ? t("rm.save") : t("rm.add")}</button>
        {of && <button type="button" className="lab-btn ghost" onClick={onClose}>{t("rm.cancel")}</button>}
      </div>
      {problem && <p className="rm-problem" role="alert">{auto(problem)}</p>}
    </form>
  );
}

/** The panel: add one, see what is due, coming up and waiting, and what was finished. */
export function Reminders({ list, about }: { list: ReminderList; about: string }) {
  const { t } = useI18n();
  const words = useWords();
  const [editing, setEditing] = useState("");
  const [testing, setTesting] = useState(false);
  const s = list.saved;
  if (!s) return <p className="lab-muted ws-pad">{t("common.serverDown")}</p>;
  const g = groups(s.items, s.now);
  const row = (r: Reminder) => editing === r.id ? <li key={r.id}><Form list={list} about={about} of={r} onClose={() => setEditing("")} /></li> : (
    <li key={r.id} className="rm-item">
      {!r.done && <button className="rm-tick" aria-label={t("rm.markDone", { what: r.text })} title={t("rm.done")} onClick={() => void list.act("done", { id: r.id })} />}
      <div className="rm-what"><b>{r.text}</b><small>{words(r, s.now)}</small></div>
      <div className="rm-acts">
        {r.done ? <button onClick={() => void list.act("reopen", { id: r.id })}>{t("rm.reopen")}</button> : (
          <>
            {r.due !== null && <a href={`/api/reminders/${r.id}.ics`} download>{t("rm.calendar")}</a>}
            <button onClick={() => setEditing(r.id)}>{t("rm.edit")}</button>
          </>
        )}
        <button onClick={() => void list.act("remove", { id: r.id })}>{t(r.done ? "rm.delete" : "rm.remove")}</button>
      </div>
    </li>
  );
  const part = (title: Key, items: Reminder[], cls = "") => items.length > 0 && <section className={cls}><h3>{t(title)}</h3><ul>{items.map(row)}</ul></section>;
  return (
    <div className="rm ws-pad">
      <Form list={list} about={about} />
      {!g.due.length && !g.coming.length && !g.tasks.length && <p className="lab-muted">{t("rm.none")}</p>}
      {part("rm.due", g.due, "rm-due")}
      {part("rm.coming", g.coming)}
      {part("rm.tasks", g.tasks)}
      {g.finished.length > 0 && <details><summary>{t("rm.finished", { n: g.finished.length })}</summary><ul>{g.finished.map(row)}</ul></details>}
      <div className="rm-how">
        <p>{s.popup_problem ? t("rm.how.problem", { msg: s.popup_problem }) : t(s.popups ? "rm.how.popup" : "rm.how.page")}</p>
        {(s.popups || s.popup_problem) && <button className="lab-btn" disabled={testing} onClick={async () => { setTesting(true); await list.testPopup(); setTesting(false); }}>{t("rm.test")}</button>}
      </div>
    </div>
  );
}
