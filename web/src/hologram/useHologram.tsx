import { Suspense, lazy, useEffect, useMemo, useState, type ReactNode } from "react";
import type { SessionView, Step3D } from "../types";
import { useI18n } from "../i18n";
import type { HoloStep } from "./HoloSteps.tsx";

// three.js is large, so the 3D views load only once there is something to show
const HoloSteps = lazy(() => import("./HoloSteps.tsx").then((m) => ({ default: m.HoloSteps })));
const Viewer3D = lazy(() => import("../Viewer3D").then((m) => ({ default: m.Viewer3D })));

/**
 * The steps the hologram may act out: only ones the mechanic has given. One that can't be undone and still waits
 * for a spoken yes isn't drawn, so the picture never runs ahead of the safety checks.
 */
export function givenSteps(view: SessionView | null): HoloStep[] {
  return (view?.steps ?? []).filter((s) => s.status === "active" || s.status === "done" || s.status === "failed")
    .map((s) => ({ id: s.id, text: s.text, done: s.status === "done" }));
}

/** Nothing is drawn for a job that belongs to a professional, or while there's a danger to step away from. */
export const mayShow = (view: SessionView | null): boolean =>
  !!view?.device && view.risk_level !== "red" && !view.hazard && !view.escalated;

/** The hologram for a repair call: opens by itself with the first step where there's room, and from the dock any time. */
export function useHologram(view: SessionView | null, expert: Step3D | null, ask: boolean):
  { open: boolean; fresh: boolean; onToggle: () => void; view: ReactNode } | null {
  const { t } = useI18n();
  const [choice, setChoice] = useState<boolean | null>(null);
  const [seen, setSeen] = useState(0);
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
          : <HoloSteps device={view.device} steps={steps} of={view.steps.length} at={current >= 0 ? current + 1 : steps.length} ask={ask}
              words={view.diagnosis ? [view.diagnosis] : []} onClose={close} />}
      </Suspense>
    ),
  };
}
