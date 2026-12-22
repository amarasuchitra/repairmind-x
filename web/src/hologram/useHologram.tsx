import { Suspense, lazy, useEffect, useMemo, useState, type ReactNode } from "react";
import type { SessionView, Step3D } from "../types";
import { useI18n } from "../i18n";
import { deviceName, givenSteps, mayShow } from "../workspace/chats.ts";

// three.js is large, so the 3D views load only once there is something to show
const HoloSteps = lazy(() => import("./HoloSteps.tsx").then((m) => ({ default: m.HoloSteps })));
const Viewer3D = lazy(() => import("../Viewer3D").then((m) => ({ default: m.Viewer3D })));

/** The hologram for a repair call: opens by itself with the first step where there's room, and from the dock any time. */
export function useHologram(view: SessionView | null, expert: Step3D | null, ask: boolean, wanted = 0):
  { open: boolean; fresh: boolean; onToggle: () => void; view: ReactNode } | null {
  const { t } = useI18n();
  const [choice, setChoice] = useState<boolean | null>(null);
  const [seen, setSeen] = useState(0);
  // the mechanic opened it
  useEffect(() => { if (wanted) setChoice(true); }, [wanted]);
  const steps = useMemo(() => givenSteps(view), [view]);
  const show = mayShow(view);
  const roomy = typeof matchMedia === "function" && matchMedia("(min-width: 1100px)").matches;
  const open = show && (choice ?? (roomy && steps.length > 0));
  useEffect(() => { if (open) setSeen(steps.length); }, [open, steps.length]);
  if (!show || !view) return null;
  const close = () => setChoice(false);
  const current = steps.findIndex((s) => !s.done);
  return {
    open, fresh: steps.length > seen, onToggle: () => setChoice(!open),
    view: (
      <Suspense fallback={<div className="viewer3d-msg">{t("call.loading3d")}</div>}>
        {expert ? <Viewer3D step={expert} />
          : <HoloSteps device={deviceName(view)} steps={steps} of={view.steps.length} at={current >= 0 ? current + 1 : steps.length} ask={ask}
              words={view.diagnosis ? [view.diagnosis] : []} onClose={close} />}
      </Suspense>
    ),
  };
}
