import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useTextStream } from "@livekit/components-react";
import { useI18n } from "../i18n";
import { TOPIC_VOICE } from "./voiceLock.ts";
import "./voice.css";

/** Inside a live room: a short note when the voice lock left somebody else's speech out, so silence isn't a mystery. */
export function IgnoredNote() {
  const { t } = useI18n();
  const { textStreams } = useTextStream(TOPIC_VOICE);
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!textStreams.length) return;
    setShow(true);
    const id = window.setTimeout(() => setShow(false), 3500);
    return () => window.clearTimeout(id);
  }, [textStreams.length]);
  return show ? createPortal(<div className="vl-note" role="status">{t("vl.ignored")}</div>, document.body) : null;
}
