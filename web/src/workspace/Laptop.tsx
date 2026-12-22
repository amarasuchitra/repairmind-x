import { useEffect, useState } from "react";
import { useI18n } from "../i18n";

/** Something the assistant wants to do on the laptop. It only happens if the person taps the button. */
export interface LaptopAsk { id: string; title: string; lines: string[]; button: string }
export interface LaptopReply { text: string; off?: boolean; ask?: LaptopAsk }

/** The guide's flat arguments as the server wants them: the action, and everything else beside it. */
export function laptopArgs(a: Record<string, string>): { action: string; args: Record<string, string> } {
  const { action = "", ...args } = a;
  return { action, args };
}

/**
 * The card that stands between the assistant and the laptop. The words come from the server exactly as they will run,
 * so they are never machine-translated. It doesn't take the focus: a key pressed while typing can't approve it.
 */
export function LaptopCard({ ask, busy, onAnswer }: { ask: LaptopAsk | "offer"; busy: boolean; onAnswer: (ok: boolean) => void }) {
  const { t } = useI18n();
  const offer = ask === "offer";
  // a card that just replaced another can't take the tap meant for the old one
  const [fresh, setFresh] = useState(true);
  useEffect(() => { setFresh(true); const id = window.setTimeout(() => setFresh(false), 700); return () => window.clearTimeout(id); }, [ask]);
  const title = offer ? t("lt.offer") : ask.title;
  const lines = offer ? [t("lt.offer.see"), t("lt.offer.do"), t("lt.offer.never")] : ask.lines;
  return (
    <section className="lt-card" role="alertdialog" aria-label={title} aria-live="assertive">
      <span className="lab-kicker">{offer ? t("lt.name") : t("lt.asks")}</span>
      <b>{title}</b>
      {lines.length > 0 && <ul className={offer ? "" : "mono"}>{lines.map((x, i) => <li key={i}>{x}</li>)}</ul>}
      <div className="lt-buttons">
        <button className="lab-btn ghost" disabled={busy} onClick={() => onAnswer(false)}>{offer ? t("lt.notNow") : t("lt.no")}</button>
        <button className="lab-btn solid" disabled={busy || fresh} onClick={() => onAnswer(true)}>{busy ? t("lt.working") : offer ? t("lt.turnOn") : ask.button}</button>
      </div>
    </section>
  );
}
