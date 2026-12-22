import { useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n";
import { TEACH_SECONDS, askLater, askedLater, forgetVoice, recordWav, teachVoice, voiceStatus } from "./voiceLock.ts";
import "./voice.css";

/**
 * The one-time "learn my voice" step in the assistant panel. Until it's done the live voice answers everyone it hears;
 * afterwards only this person. The live voice stops while onBusy is true, and starts again with the new setting.
 */
export function TeachVoice({ onBusy }: { onBusy: (busy: boolean) => void }) {
  const { t, auto } = useI18n();
  const [taught, setTaught] = useState<boolean | null>(null); // null: not known, or switched off on this computer
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<"idle" | "reading" | "saving">("idle");
  const [error, setError] = useState("");
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    voiceStatus().then((s) => { if (alive.current && s.available) { setTaught(s.taught); setOpen(!s.taught && !askedLater()); } }).catch(() => undefined);
    return () => { alive.current = false; };
  }, []);

  async function teach() {
    setError("");
    setStep("reading");
    onBusy(true);
    try {
      const wav = await recordWav(TEACH_SECONDS);
      if (!alive.current) return;
      setStep("saving");
      const s = await teachVoice(wav);
      if (!alive.current) return;
      setTaught(s.taught);
      setOpen(false);
    } catch (e) {
      if (alive.current) setError(e instanceof DOMException ? t("ws.voice.blocked") : auto(e instanceof Error ? e.message : String(e)));
    } finally {
      if (alive.current) setStep("idle");
      onBusy(false);
    }
  }
  async function forget() {
    setError("");
    onBusy(true);
    try { setTaught((await forgetVoice()).taught); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { onBusy(false); }
  }

  if (taught === null) return null;
  if (!open && step === "idle") {
    return (
      <p className="vl-line">
        {taught ? <>{t("vl.on")} <button className="lab-link" onClick={() => setOpen(true)}>{t("vl.again")}</button> <button className="lab-link" onClick={() => void forget()}>{t("vl.forget")}</button></>
          : <button className="lab-link" onClick={() => setOpen(true)}>{t("vl.title")}</button>}
        {error && <span role="alert"> {error}</span>}
      </p>
    );
  }
  return (
    <section className="vl-card" aria-label={t("vl.title")}>
      <b>{t("vl.title")}</b>
      {step === "idle" ? (
        <>
          <p>{t("vl.why")}</p>
          <div className="vl-actions">
            <button className="lab-btn solid" onClick={() => void teach()}>{t("vl.start")}</button>
            <button className="lab-btn ghost" onClick={() => { if (!taught) askLater(); setError(""); setOpen(false); }}>{taught ? t("vl.cancel") : t("vl.later")}</button>
          </div>
        </>
      ) : step === "reading" ? (
        <>
          <p role="status">{t("vl.read")}</p>
          <blockquote>{t("vl.sentence")}</blockquote>
          <span className="vl-bar" aria-hidden><i style={{ animationDuration: `${TEACH_SECONDS}s` }} /></span>
        </>
      ) : <p role="status">{t("vl.saving")}</p>}
      {error && <p className="vl-err" role="alert">{error}</p>}
    </section>
  );
}
