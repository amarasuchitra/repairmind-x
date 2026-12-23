import { useState } from "react";
import { useI18n } from "../i18n";
import type { Key } from "../i18n/en.ts";
import { short } from "../build/engine.ts";
import { BY_ID } from "../build/parts.ts";
import type { Project } from "../build/project.ts";
import type { ShellSpec } from "../sim/shell.ts";
import { facingBack, growToFit, type Layout } from "./layout.ts";
import { CAD } from "./parts.gen.ts";
import { meshStl, type CaseMesh } from "./useCase.ts";

function save(data: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(data);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** The part's solids as a STEP file, unpacked from the copy that ships with the app. */
async function saveStep(id: string) {
  const r = await fetch(`${import.meta.env.BASE_URL}cad/${id}.stepz`);
  if (!r.ok || !r.body) return;
  save(await new Response(r.body.pipeThrough(new DecompressionStream("gzip"))).blob(), `${id}.step`);
}

/** The numbers behind the hologram: every part's size and where it came from, and the case's files. */
export function PartsData({ project, spec, plan, solid, onClose, onBody }: {
  project: Project; spec: ShellSpec; plan: Layout; solid: CaseMesh | null; onClose: () => void; onBody?: (s: ShellSpec) => void;
}) {
  const { t, auto } = useI18n();
  const back = facingBack(plan);
  const [cant, setCant] = useState(false);
  const name = (uid: string) => { const id = project.parts.find((p) => p.uid === uid)?.id; return id && BY_ID[id] ? auto(short(BY_ID[id])) : ""; };
  const ids = [...new Set(project.parts.map((p) => p.id))].filter((id) => CAD[id] && BY_ID[id]);
  const file = (project.name || "case").toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(0, 40) || "case";
  const mm = (id: string) => { const { min, max, body } = CAD[id]; return (body ?? max.map((v, k) => v - min[k])).map((v) => Number(v.toFixed(1))).join(" × "); };
  return (
    <aside className="xv-data" aria-label={t("xv.dataTitle")}>
      <header><b>{t("xv.dataTitle")}</b><button onClick={onClose} aria-label={t("xv.close")}>×</button></header>
      <p>{t("xv.dataIntro")}</p>
      <section>
        <h4>{t("xv.caseTitle")} · {spec.width} × {spec.height} × {spec.depth} mm</h4>
        <p>{plan.bosses.length ? t("xv.caseScrews", { n: plan.bosses.length, mm: plan.screw }) : t("xv.caseNoScrews")}</p>
        {plan.outside.length > 0 && <p>{t("xv.caseOut", { parts: plan.outside.map(name).join(", ") })}</p>}
        {(plan.left.length > 0 || back.length > 0) && (
          <div className="xv-data-left">{plan.left.length > 0 && <p>{t("xv.caseLeft", { parts: plan.left.map(name).join(", ") })}</p>}
            {back.length > 0 && <p>{t("xv.caseBackwards", { parts: back.map(name).join(", ") })}</p>}
            {onBody && !cant && <button onClick={() => { const g = growToFit(project, spec); if (g) onBody(g); else setCant(true); }}>{t("xv.caseGrow")}</button>}
            {cant && <p>{t("xv.caseCant")}</p>}</div>
        )}
        {solid ? (
          <div className="xv-data-files">
            <button onClick={() => save(new Blob([meshStl(solid.front, `${file} front`)], { type: "model/stl" }), `${file}_front.stl`)}>{t("xv.caseFront")}</button>
            <button onClick={() => save(new Blob([meshStl(solid.back, `${file} back`)], { type: "model/stl" }), `${file}_back.stl`)}>{t("xv.caseBack")}</button>
          </div>
        ) : <p>{t("xv.caseWait")}</p>}
      </section>
      <ul>
        {ids.map((id) => {
          const c = CAD[id];
          return (
            <li key={id}>
              <div><b>{auto(short(BY_ID[id]))}</b><span className="mono">{mm(id)} mm</span></div>
              <small className={c.sure}>{t(`xv.sure.${c.sure}` as Key)}</small>
              {c.varies && <small>{auto(c.varies)}</small>}
              <div className="xv-data-files">
                {c.src.map(([what, url]) => (url ? <a key={what} href={url} target="_blank" rel="noreferrer" title={what}>{t("xv.source")}</a> : null))}
                <button onClick={() => void saveStep(id)}>{t("xv.step")}</button>
              </div>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}
