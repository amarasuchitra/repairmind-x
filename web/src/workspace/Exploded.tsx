import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { ContactShadows, Environment, Html, Lightformer, Line, OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import { useI18n } from "../i18n";
import type { Project } from "../build/project.ts";
import type { Report } from "../build/engine.ts";
import { buildShell, halfMesh, type ShellSpec } from "../sim/shell.ts";
import { at, explode, shapeLabel, type Piece } from "./explode.ts";
import { HoloLevel, ShellHalf, shellGeometry, type Look } from "./models.tsx";
import { Glow, Names, Projector } from "../hologram/look.tsx";
import { GLOW, buildStage, move, startOf, type BuildMove, type BuildStage } from "./steps3d.ts";
import { BB_H, bench as benchFor } from "../cad/bench.ts";
import { BenchScene, type BenchNow } from "../cad/BenchScene.tsx";
import { CadPart } from "../cad/CadPart.tsx";
import { layout as layoutFor } from "../cad/layout.ts";
import { CAD } from "../cad/parts.gen.ts";
import { responses } from "../cad/respond.ts";
import { fitLesson, fitMoves, fitOrder, prepLesson, responseLesson, stepLesson, wireLesson, type Lesson } from "../cad/teach.ts";
import { useCase } from "../cad/useCase.ts";
import { PartsData } from "../cad/PartsData.tsx";

const ACCENT = "#46e2ff";

/**
 * The product pulled apart in 3D: the two halves of its body and every part inside on its own level, each with a
 * label on a leader line, over a glowing base ring. Tap a label to ask the assistant about that part.
 */
export function Exploded({ project, body, sample, onAsk, report, step, wireAt, onStep, onBody }: {
  project: Project;
  body: { spec: ShellSpec; source: string };
  /** an example, not the person's own project: says so on the view */
  sample?: boolean;
  onAsk?: (label: string) => void;
  /** with the report and a step, the view acts the build steps out one at a time */
  report?: Report;
  step?: number;
  /** go straight to this wire of the wiring step, each time k changes */
  wireAt?: { n: number; k: number };
  onStep?: (n: number) => void;
  /** change the body, when the parts don't fit in it */
  onBody?: (spec: ShellSpec) => void;
}) {
  const { t, auto } = useI18n();
  const [apart, setApart] = useState(true);
  const [spin, setSpin] = useState(false);
  const [look, setLook] = useState<Look>("holo");
  const [sub, setSub] = useState<Pick<BuildMove, "wire" | "sub"> | null>(null);
  const [guided, setGuided] = useState(true);
  const [data, setData] = useState(false);
  const [replay, setReplay] = useState(0);
  const [resetN, setResetN] = useState(0);
  const [view, setView] = useState({ w: 800, h: 600 });
  const compact = view.w < 560;
  const box = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  /** a wide, low view has the words beside the hologram, so neither squeezes the other */
  const [beside, setBeside] = useState(false);
  useEffect(() => {
    if (!root.current || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => { const { width: w, height: h } = e.contentRect; setBeside(w > 620 && w > h * 1.05); });
    ro.observe(root.current);
    return () => ro.disconnect();
  }, []);
  const shape = shapeLabel(body.source);
  const plan = useMemo(() => layoutFor(project, body.spec), [project, body.spec]);
  const layout = useMemo(() => explode(project, body.spec, shape, plan), [project, body.spec, shape, plan]);
  const solid = useCase(body.spec, plan);
  const desk = useMemo(() => (report ? benchFor(project, report) : null), [project, report]);
  const answers = useMemo(() => (report ? responses(project, report) : []), [project, report]);
  const total = report?.steps.length ?? 0;
  const extra = useMemo(() => ({ prep: desk?.prep.length ?? 0, tries: desk ? answers.length : 0, fit: fitMoves(project, plan) }), [desk, answers, project, plan]);
  const stepNow = Math.min(Math.max(1, step ?? 1), Math.max(1, total));
  const at: BuildMove = useMemo(() => (sub ? { step: stepNow, ...sub } : report ? startOf(report, stepNow, extra) : { step: stepNow, wire: 0 }), [sub, report, stepNow, extra]);
  const stage = useMemo<BuildStage | null>(() => (guided && report && total ? buildStage(report, layout.pieces, at) : null), [guided, report, total, layout, at]);
  const go = (dir: 1 | -1) => {
    if (!report) return;
    const next = move(report, at, dir, extra);
    own.current = next.step;
    setSub({ wire: next.wire, ...(next.sub ? { sub: next.sub } : {}) });
    if (next.step !== at.step) onStep?.(next.step);
  };
  // another step chosen elsewhere (the step card, or the assistant) starts at its beginning
  const own = useRef(stepNow);
  useEffect(() => {
    if (stepNow !== own.current) setSub(null);
    own.current = stepNow;
  }, [stepNow]);
  useEffect(() => {
    if (wireAt?.n && report && wireAt.n <= report.conns.length && report.steps[stepNow - 1]?.kind === "wire") { setGuided(true); setSub({ wire: wireAt.n }); }
  }, [wireAt?.k, stepNow]); // eslint-disable-line react-hooks/exhaustive-deps
  const kind = stage?.kind;
  const answer = kind === "test" && at.sub ? answers[at.sub - 1] ?? null : null;
  /** going into the case one part at a time: which piece is moving now, and which are already in */
  const fitting = useMemo(() => {
    if (kind !== "fit" || !extra.fit || !at.sub) return null;
    const order = fitOrder(plan), last = at.sub === extra.fit;
    const inNow = order.slice(0, last ? order.length : Math.max(0, at.sub - 1));
    return { now: at.sub === 1 ? null : last ? "close" as const : inNow[inNow.length - 1].uid, uids: new Set(inNow.map((m) => m.uid)), front: new Set(order.filter((m) => m.side === "front").map((m) => m.uid)) };
  }, [kind, extra, at, plan]);
  /** the wiring and the trying out happen on the desk; everything else on the product itself */
  const onDesk = !!stage && !!desk && (kind === "wire" || !!answer);
  const reduced = useMemo(() => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches, []);
  // the signal's journey, one leg at a time: the part notices, the wire in, the code, the wire out, the part acts
  const [leg, setLeg] = useState(0);
  useEffect(() => {
    if (!answer) return;
    setLeg(answer.sense ? 0 : 2);
    if (reduced) return;
    const id = setInterval(() => setLeg((x) => (x + 1) % 6), 2200);
    return () => clearInterval(id);
  }, [answer, reduced]);
  const lesson = useMemo<Lesson | null>(() => {
    if (!report || !stage) return null;
    if (kind === "wire" && desk) return at.wire ? wireLesson(project, report, desk, at.wire) : prepLesson(report, desk, at.sub ?? 1);
    if (fitting && at.sub) return fitLesson(project, report, plan, at.sub);
    if (answer) return responseLesson(answer);
    return stepLesson(report, at.step);
  }, [report, stage, kind, desk, at, answer, project, fitting, plan]);
  const benchNow = useMemo<BenchNow | null>(() => {
    if (!onDesk || !desk) return null;
    if (answer) {
      const boardUid = desk.parts[0].uid;
      const sw = (list: number[], toBoard: boolean) => list.map((n) => ({ n, toBoard }));
      const steps = [
        { parts: answer.sense ? [answer.sense.uid] : [boardUid], wires: [] },
        { parts: answer.sense ? [answer.sense.uid, boardUid] : [boardUid], wires: answer.sense ? sw(answer.sense.wires, true) : [] },
        { parts: [boardUid], wires: [] },
        { parts: [boardUid], wires: answer.act ? sw(answer.act.wires, false) : [] },
        { parts: [answer.act?.uid ?? boardUid, ...answer.then.map((x) => x.uid)], wires: answer.then.flatMap((x) => sw(x.wires, false)) },
        { parts: [answer.act?.uid ?? boardUid, ...answer.then.map((x) => x.uid)], wires: answer.then.flatMap((x) => sw(x.wires, false)) },
      ];
      return { done: [...desk.prep, ...desk.wires], now: null, live: { ...steps[leg], glow: leg >= 4 ? answer.colour ?? "#ffd166" : undefined } };
    }
    if (at.wire) return { done: [...desk.prep, ...desk.wires.slice(0, at.wire - 1)], now: desk.wires[at.wire - 1] };
    const i = (at.sub ?? 1) - 1;
    return { done: desk.prep.slice(0, i), now: desk.prep[i] };
  }, [onDesk, desk, answer, leg, at]);
  const now = report?.steps[at.step - 1];
  const open = stage ? stage.pose !== "together" : apart;
  const shell = useMemo(() => buildShell(body.spec, 96), [body.spec]);
  // the plain shell shows at once; the real case, with its posts and openings, takes its place when it is ready
  const plainFront = useMemo(() => shellGeometry(halfMesh(shell, 1)), [shell]);
  const plainBack = useMemo(() => shellGeometry(halfMesh(shell, -1)), [shell]);
  useEffect(() => () => { plainFront.dispose(); plainBack.dispose(); }, [plainFront, plainBack]);
  const front = solid?.front ?? plainFront, back = solid?.back ?? plainBack;

  // narrow views get numbered badges and a legend instead of long labels
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => {
      const w = Math.round(e.contentRect.width), h = Math.round(e.contentRect.height);
      setView((v) => (Math.abs(v.w - w) > 40 || Math.abs(v.h - h) > 40 ? { w, h } : v));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const s = layout.span;
  const ringZ = layout.bottom - body.spec.depth * 0.75 - 6;
  const mid = (layout.top + body.spec.depth * 0.5 + ringZ) / 2;
  // stand back far enough that the whole stack, and the labels beside it, fit whatever the shape of the view
  const cam = useMemo(() => {
    const tan = Math.tan((36 / 2) * (Math.PI / 180));
    const aspect = Math.max(0.3, view.w / Math.max(1, view.h));
    const tall = (layout.top + body.spec.depth * 0.5 - ringZ) * (compact ? 1.4 : 1.18);
    const labelPx = compact ? 0 : 150;
    const wide = 2 * (layout.radius + 30) * 1.12 * (view.w / Math.max(80, view.w - 2 * labelPx));
    const d = Math.max(tall / 2 / tan, wide / 2 / (tan * aspect)) * 1.04;
    const dir = new THREE.Vector3(0.5, 0.36, 1).normalize().multiplyScalar(d);
    return { pos: [dir.x, dir.y, dir.z] as [number, number, number], d };
  }, [view, layout, body.spec.depth, ringZ, compact]);
  const deskMid = useMemo<[number, number]>(() => (desk ? [(desk.size.x0 + desk.size.x1) / 2, (desk.size.y0 + desk.size.y1) / 2] : [0, 0]), [desk]);
  const deskR = desk ? Math.hypot(desk.size.x1 - desk.size.x0, desk.size.y1 - desk.size.y0) / 2 : 100;
  // in a step, come in close on the pieces it is about
  const focus = useMemo(() => {
    if (!stage) return null;
    if (onDesk && desk) {
      const tan = Math.tan((18 * Math.PI) / 180), aspect = view.w / Math.max(1, view.h);
      const world = (v: number[]) => new THREE.Vector3(v[0] - deskMid[0], v[2] - mid, -(v[1] - deskMid[1]));
      const dir = new THREE.Vector3(0, 1, 0.62);
      const fit = (w: number, h: number) => Math.max(h / 2 / tan, w / 2 / (tan * aspect)) * 1.12;
      const all = { c: world([deskMid[0], deskMid[1], 0]), d: fit(desk.size.x1 - desk.size.x0 + 20, (desk.size.y1 - desk.size.y0) * 0.95 + 20), dir };
      if (answer || !benchNow?.now?.runs.length) return all;
      const b = new THREE.Box3().setFromPoints(benchNow.now.runs.flatMap((r) => [world(r.a.at), world(r.b.at)]));
      const sz = b.getSize(new THREE.Vector3());
      return { c: b.getCenter(new THREE.Vector3()), d: Math.min(all.d, fit(sz.x + 46, sz.z + 46)), dir };
    }
    if (fitting) {
      const up = body.spec.depth * 1.5;
      const m = plan.mounts.find((x) => x.uid === fitting.now);
      if (m) return { c: new THREE.Vector3(m.c[0] * 0.6, (m.z0 + m.z1) / 2 + (m.side === "front" ? up : 0) - mid, -m.c[1] * 0.6), d: layout.radius * 3.4, dir: new THREE.Vector3(0.35, m.side === "front" ? -0.55 : 1.05, 1) };
      return { c: new THREE.Vector3(0, (fitting.now ? 0.35 : 0.5) * up - mid, 0), d: layout.radius * 5.2, dir: new THREE.Vector3(0.4, 0.5, 1) };
    }
    const world = (p: Piece) => { const [x, y, z] = stage.pose === "apart" ? p.apart : p.home; return new THREE.Vector3(x, z - mid, -y); };
    if (stage.pose === "together" && !stage.lift.length) return { c: new THREE.Vector3(0, -mid, 0), d: layout.radius * 5 };
    const pts = layout.pieces.filter((p) => stage.active.includes(p.key)).map(world);
    if (stage.pose !== "apart" || !pts.length) return { c: new THREE.Vector3(), d: cam.d };
    const b = new THREE.Box3().setFromPoints(pts);
    const r = b.min.distanceTo(b.max) / 2 + (pts.length > 1 ? 34 : 46);
    const narrow = Math.max(1, 1.5 / (view.w / Math.max(1, view.h)));
    return { c: b.getCenter(new THREE.Vector3()), d: Math.min(cam.d, (r / Math.tan((18 * Math.PI) / 180)) * narrow) };
  }, [stage, layout, mid, cam, view, onDesk, desk, deskMid, answer, benchNow, fitting, plan]);
  const label = (p: Piece) => (p.id ? auto(p.label) : p.kind === "shellTop" ? t("xv.top", { shape: auto(shape) }) : t("xv.bottom", { shape: auto(shape) }));

  return (
    <div className={`xv${beside ? " beside" : ""}`} ref={root}>
      <div className="xv-canvas" ref={box}>
      <Canvas key={`${resetN}:${view.w}x${view.h}`} camera={{ position: cam.pos, fov: 36, near: 1, far: cam.d * 10 }} dpr={[1, 1.5]} gl={{ alpha: true, antialias: true }}>
        {look === "real" ? (
          <>
            <ambientLight intensity={0.25} />
            <directionalLight position={[s, s * 2, s * 1.2]} intensity={1.6} />
            <directionalLight position={[-s * 1.5, s * 0.6, -s]} intensity={0.5} color="#9fc6ff" />
            <Environment resolution={256} frames={1}>
              <Lightformer form="rect" intensity={3} position={[0, 5, -6]} scale={[12, 3, 1]} color="#ffffff" />
              <Lightformer form="rect" intensity={1.6} position={[-6, 2, 2]} rotation-y={Math.PI / 2} scale={[8, 3, 1]} color="#cfe6ff" />
              <Lightformer form="rect" intensity={1.2} position={[6, 1, 2]} rotation-y={-Math.PI / 2} scale={[8, 3, 1]} color="#ffe9cf" />
              <Lightformer form="ring" intensity={2} position={[0, 8, 0]} rotation-x={Math.PI / 2} scale={4} color="#ffffff" />
            </Environment>
          </>
        ) : (
          <>
            <ambientLight intensity={0.4} />
            <pointLight position={[0, 0, 0]} color={ACCENT} intensity={1.5} distance={s * 2} decay={1} />
          </>
        )}
        {onDesk && desk && benchNow ? (
          <group rotation={[-Math.PI / 2, 0, 0]} position={[-deskMid[0], -mid, deskMid[1]]}>
            <BenchScene bench={desk} state={benchNow} look={look} reduced={reduced} compact={compact} />
          </group>
        ) : (
        <group rotation={[-Math.PI / 2, 0, 0]} position={[0, -mid, 0]}>
          {fitting ? (
            <CaseFit pieces={layout.pieces} f={fitting} front={front} back={back} look={look} lift={body.spec.depth * 1.5} instant={reduced} replay={replay} bosses={plan.bosses} screw={plan.screw} />
          ) : layout.pieces.map((p, i) => (
            <Moving key={p.key} piece={p} apart={open || !!stage?.lift.includes(p.key)} instant={reduced} loop={stage?.pose === "assemble" ? replay : null}>
              <HoloLevel.Provider value={!stage ? 1 : stage.active.includes(p.key) ? (stage.active.length > 3 ? 1.2 : 2.2) : 0.3}>
              {p.kind === "shellTop" || p.kind === "shellBottom"
                ? <ShellHalf geo={p.kind === "shellTop" ? front : back} look={look} top={p.kind === "shellTop"} />
                : <group rotation={[p.flip ? Math.PI : 0, 0, (p.turn ?? 0) * (Math.PI / 180), "ZYX"]}><CadPart id={p.id!} look={look} glow /></group>}
              </HoloLevel.Provider>
              {(stage ? stage.active.length <= 3 && stage.active.includes(p.key) : apart) && (
                <Callout piece={p} n={i + 1} radius={layout.radius} near={!!stage} compact={compact && !stage} text={label(p)} mm={data && p.id ? sizeText(p.id) : undefined}
                  onClick={onAsk ? () => onAsk(label(p)) : undefined} />
              )}
            </Moving>
          ))}
          {/* the screws that hold it, on their way in while it goes together */}
          {open && !fitting && plan.bosses.map((b, i) => <Screw key={i} at={[b.x, b.y, layout.bottom - body.spec.depth / 2 - plan.screw - 4]} length={plan.screw} look={look} />)}
          {stage?.usb && <UsbCable pieces={layout.pieces} board={stage.usb} radius={layout.radius} text={t("xv.usb")} />}
          {/* put together, the lights inside glow through the frosted shell like the real night light */}
          {!open && look === "real" && <pointLight position={[0, 0, 0]} color="#ffc977" intensity={3} distance={layout.radius * 3} decay={1} />}
          {look === "real" && <BaseRing radius={layout.radius} z={ringZ} />}
        </group>
        )}
        {look === "real" && !onDesk && <ContactShadows position={[0, ringZ - mid + 0.5, 0]} scale={layout.radius * 3.2} blur={2.4} far={s} opacity={0.55} resolution={512} color="#000814" />}
        {look === "holo" && <><Projector radius={onDesk ? deskR * 0.98 : layout.radius} y={onDesk ? -mid - BB_H - 1 : ringZ - mid} height={onDesk ? deskR * 0.5 : layout.radius * 1.7} quiet={onDesk} /><Glow /></>}
        {onDesk && <Names />}
        <Focus on={stage ? focus : null} home={cam.pos} step={`${at.step}:${at.wire}:${at.sub ?? 0}:${guided}`} instant={reduced} />
        <OrbitControls makeDefault enablePan={false} autoRotate={spin} autoRotateSpeed={0.8} minDistance={s * 0.5} maxDistance={cam.d * 2.5} target={[0, 0, 0]} />
      </Canvas>
      {data && <PartsData project={project} spec={body.spec} plan={plan} solid={solid} onClose={() => setData(false)} onBody={onBody} />}
      </div>

      <div className="xv-tools" role="group" aria-label={t("xv.controls")}>
        {total > 0 && (
          <button className={guided ? "on" : ""} aria-pressed={guided} onClick={() => setGuided((x) => !x)} title={t("xv.steps")}>
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="M4 19h5v-5h5V9h5V4" /></svg>
            <span>{t("xv.steps")}</span>
          </button>
        )}
        <button className={!stage && apart ? "on" : ""} aria-pressed={!stage && apart} onClick={() => { if (stage) { setGuided(false); setApart(true); } else setApart((x) => !x); }} title={!stage && apart ? t("xv.together") : t("xv.apart")}>
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="M12 3 4 7l8 4 8-4-8-4ZM4 12l8 4 8-4M4 17l8 4 8-4" /></svg>
          <span>{!stage && apart ? t("xv.together") : t("xv.apart")}</span>
        </button>
        <button className={look === "holo" ? "on" : ""} aria-pressed={look === "holo"} onClick={() => setLook((x) => (x === "real" ? "holo" : "real"))} title={look === "real" ? t("xv.holo") : t("xv.real")}>
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="M12 3v3M5.6 5.6l2.1 2.1M3 12h3M18.4 5.6l-2.1 2.1M21 12h-3" /><circle cx="12" cy="14" r="4" /><path d="M6 21h12" /></svg>
          <span>{look === "real" ? t("xv.holo") : t("xv.real")}</span>
        </button>
        <button className={spin ? "on" : ""} aria-pressed={spin} onClick={() => setSpin((x) => !x)} title={t("xv.spin")}>
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v4h-4" /></svg>
          <span>{t("xv.spin")}</span>
        </button>
        <button className={data ? "on" : ""} aria-pressed={data} onClick={() => setData((x) => !x)} title={t("xv.data")}>
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="M3 8h18v8H3zM7 8v3M11 8v4M15 8v3M19 8v4" /></svg>
          <span>{t("xv.data")}</span>
        </button>
        <button onClick={() => { setSpin(false); setResetN((n) => n + 1); }} title={t("xv.reset")}>
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="M4 9V4h5M20 15v5h-5M4 4l6 6M20 20l-6-6" /></svg>
          <span>{t("xv.reset")}</span>
        </button>
      </div>

      <div className="xv-name">
        <span className="xv-kicker">{sample ? t("xv.example") : t("xv.yours")}</span>
        <b>{auto(project.name || t("xv.untitled"))}</b>
      </div>

      {stage && now && lesson && (
        <div className="xv-guide" role="group" aria-label={t("xv.steps")}>
          <div className="xv-guide-head" aria-live="polite">
            <div className="xv-guide-text">
              <span className="xv-kicker">{t("gd.stepOf", { n: at.step, total })}{kind === "wire" && at.wire ? ` · ${t("xv.wireOf", { n: at.wire, total: stage.wireCount })}` : kind === "wire" ? ` · ${t("xv.readyOf", { n: at.sub ?? 1, total: extra.prep })}` : fitting ? ` · ${t("xv.fitOf", { n: at.sub ?? 1, total: extra.fit })}` : answer ? ` · ${t("xv.tryOf", { n: at.sub ?? 1, total: extra.tries })}` : ""}</span>
              {stage.wire && at.wire
                ? <b><i className="xv-wire" style={{ background: GLOW[stage.wire.colour] ?? ACCENT }} aria-hidden />{stage.wire.from} → {stage.wire.to} <small>{stage.wire.colour === "black" ? t("xv.wireBlack") : t("xv.wireHow", { colour: auto(stage.wire.colour) })}</small></b>
                : <b>{auto(lesson.title)}</b>}
              {kind === "wire" && <small>{t("xv.powerOff")}</small>}
            </div>
            <div className="xv-guide-nav">
              <button disabled={at.step === 1 && !at.wire && (at.sub ?? 1) === 1} onClick={() => go(-1)}>‹ {t("ws.step.back")}</button>
              {stage.pose === "assemble" && <button onClick={() => setReplay((x) => x + 1)}>{t("holo.replay")}</button>}
              <button className="go" disabled={!report || move(report, at, 1, extra) === at} onClick={() => go(1)}>{kind === "wire" && at.wire < stage.wireCount ? (at.wire ? t("xv.nextWire") : t("ws.step.next")) : t("ws.step.next")} ›</button>
            </div>
          </div>
          {answer && (
            <ol className="xv-flow">
              <li className={leg <= 1 && answer.sense ? "on" : ""}><b>{t("xv.notices")}</b><span>{answer.sense ? auto(answer.sense.happens) : t("xv.byItself")}</span></li>
              <li className={leg === 2 ? "on" : ""}><b>{t("xv.decides")}</b><span className="xv-code">{answer.code.map((c) => <span key={c.n}><code><i>{c.n}</i>{c.code}</code><small>{auto(c.says)}</small></span>)}</span></li>
              <li className={leg >= 3 ? "on" : ""}><b>{t("xv.acts")}</b><span>{answer.act ? auto(answer.act.happens) : ""}</span></li>
            </ol>
          )}
          <div className="xv-lesson">
            <section><h4>{t(answer ? "xv.try" : "xv.do")}</h4>{lesson.do.length > 1 ? <ol>{lesson.do.map((x) => <li key={x}>{auto(x)}</li>)}</ol> : <p>{auto(lesson.do[0] ?? "")}</p>}</section>
            {lesson.why && <section><h4>{t("xv.why")}</h4><p>{auto(lesson.why)}</p></section>}
            {lesson.check && <section className="ok"><h4>{t(answer ? "xv.see" : "xv.check")}</h4><p>{auto(lesson.check)}</p></section>}
            {(lesson.watch || lesson.safety) && <section className="watch"><h4>{t(answer ? "xv.ifNot" : "xv.watch")}</h4>{[lesson.watch, ...(lesson.safety ?? [])].filter((x): x is string => !!x).map((x) => <p key={x}>{auto(x)}</p>)}</section>}
          </div>
        </div>
      )}

      {compact && apart && !stage && (
        <ol className="xv-legend" aria-label={t("xv.parts")}>
          {layout.pieces.map((p, i) => (
            <li key={p.key}><button onClick={onAsk ? () => onAsk(label(p)) : undefined}><b>{i + 1}</b>{label(p)}</button></li>
          ))}
        </ol>
      )}
    </div>
  );
}

/** Eases a piece between its place in the product and its place in the pulled-apart stack. */
function Moving({ piece, apart, instant, loop, children }: { piece: Piece; apart: boolean; instant: boolean; /** goes together once each time this changes; null: just sits */ loop: number | null; children: React.ReactNode }) {
  const g = useRef<THREE.Group>(null);
  const k = useRef(apart ? 1 : 0);
  const since = useRef(0);
  useEffect(() => { since.current = 0; }, [loop]);
  useFrame((_, dt) => {
    since.current += dt;
    // going together: apart for a moment, then in, and again
    const want = loop === null ? (apart ? 1 : 0) : instant || since.current % 6 > 1.6 ? 0 : 1;
    k.current = instant ? want : k.current + (want - k.current) * Math.min(1, dt * 4);
    const [x, y, z] = at(piece, k.current);
    g.current?.position.set(x, y, z);
  });
  const [x, y, z] = at(piece, k.current);
  return <group ref={g} position={[x, y, z]}>{children}</group>;
}

function Callout({ piece, n, radius, near, compact, text, mm, onClick }: {
  piece: Piece; n: number; radius: number; /** close in on a step: the label sits right by its piece */ near: boolean; compact: boolean; text: string; /** its size, when sizes are shown */ mm?: string; onClick?: () => void;
}) {
  // the line runs out sideways from the piece to a point past the body's edge, at the piece's own level
  const reach = compact ? 0 : near ? piece.side * (piece.size[0] / 2 + 6) : piece.side * (radius * 0.95 + 26) - piece.apart[0];
  const end: [number, number, number] = [reach, 0, 0];
  return (
    <>
      {!compact && <Line points={[[0, 0, 0], end]} color={ACCENT} lineWidth={1.2} transparent opacity={0.75} />}
      <Html position={end} zIndexRange={[30, 0]} style={{ pointerEvents: "auto" }}>
        <button className={`xv-callout${compact ? " num" : ""}${piece.side < 0 ? " left" : ""}`} onClick={onClick} tabIndex={-1} aria-hidden={compact || undefined}>
          {compact ? <b>{n}</b> : <><i aria-hidden />{text}{mm && <small>{mm}</small>}</>}
        </button>
      </Html>
    </>
  );
}

/** Eases the camera to what the step is about; once there, dragging and zooming are the person's. */
function Focus({ on, home, step, instant }: { on: { c: THREE.Vector3; d: number; /** where to look from, if not the usual side */ dir?: THREE.Vector3 } | null; home: [number, number, number]; step: string; instant: boolean }) {
  const left = useRef(0);
  const first = useRef(true);
  useEffect(() => { left.current = 1; }, [step, on?.d]);
  useFrame(({ camera, controls }, dt) => {
    const c = controls as unknown as { target: THREE.Vector3; update: () => void } | null;
    if (!c || left.current <= 0) return;
    left.current -= dt;
    const target = on?.c ?? new THREE.Vector3();
    const pos = new THREE.Vector3(...home);
    if (on) (on.dir ? pos.copy(on.dir) : pos).normalize().multiplyScalar(on.d).add(target);
    const k = instant || first.current || left.current <= 0 ? 1 : Math.min(1, dt * 6);
    first.current = false;
    c.target.lerp(target, k);
    camera.position.lerp(pos, k);
    c.update();
  });
  return null;
}

const sizeText = (id: string) => { const { min, max, body } = CAD[id]; return `${(body ?? max.map((v, k) => v - min[k])).map((v) => Number(v.toFixed(1))).join(" × ")} mm`; };

/** The case being filled: the back half on the table, the front half held above it, and the part to fit now on its way in. */
function CaseFit({ pieces, f, front, back, look, lift, instant, replay, bosses, screw }: {
  pieces: Piece[]; f: { now: string | null; uids: Set<string>; front: Set<string> }; front: THREE.BufferGeometry; back: THREE.BufferGeometry; look: Look; lift: number; instant: boolean; replay: number; bosses: { x: number; y: number; seat: number }[]; screw: number;
}) {
  const closing = f.now === "close";
  const at = (p: Piece) => <group position={p.home} rotation={[p.flip ? Math.PI : 0, 0, (p.turn ?? 0) * (Math.PI / 180), "ZYX"]}><CadPart id={p.id!} look={look} glow={p.uid === f.now || closing ? true : undefined} /></group>;
  const show = (up: boolean) => pieces.filter((p) => p.uid && f.uids.has(p.uid) && f.front.has(p.uid) === up).map((p) => (
    <HoloLevel.Provider key={p.key} value={p.uid === f.now ? 2.2 : 0.7}>
      {/* back parts come down into the back half, front parts go up into the front half */}
      {p.uid === f.now ? <Slide from={up ? -42 : 52} loop={replay} instant={instant}>{at(p)}</Slide> : at(p)}
    </HoloLevel.Provider>
  ));
  const top = <><HoloLevel.Provider value={f.now && !closing && !f.front.has(f.now) ? 0.25 : 1}><ShellHalf geo={front} look={look} top /></HoloLevel.Provider>{show(true)}</>;
  return (
    <group>
      <HoloLevel.Provider value={f.now && !closing && f.front.has(f.now) ? 0.25 : 1}><ShellHalf geo={back} look={look} top={false} /></HoloLevel.Provider>
      {show(false)}
      {closing ? <Slide from={lift} loop={replay} instant={instant}>{top}</Slide> : <group position={[0, 0, lift]}>{top}</group>}
      {closing && bosses.map((b, i) => <Slide key={i} from={-screw - 14} loop={replay} instant={instant} wait={1.4 + i * 0.25}><Screw at={[b.x, b.y, -b.seat]} length={screw} look={look} /></Slide>)}
    </group>
  );
}

/** Moves along the case's depth from an offset into place, again every few seconds. */
function Slide({ from, loop, instant, wait = 0, children }: { from: number; loop: number; instant: boolean; wait?: number; children: React.ReactNode }) {
  const g = useRef<THREE.Group>(null);
  const t = useRef(0);
  useEffect(() => { t.current = 0; }, [loop]);
  useFrame((_, dt) => {
    t.current += dt;
    const k = instant ? 1 : Math.min(1, Math.max(0, ((t.current % 6.5) - 0.6 - wait) / 1.3));
    g.current?.position.set(0, 0, from * (1 - k * k * (3 - 2 * k)));
  });
  return <group ref={g} position={[0, 0, instant ? 0 : from]}>{children}</group>;
}

/** A screw of the size to buy: at is the underside of its head. */
function Screw({ at, length, look }: { at: [number, number, number]; length: number; look: Look }) {
  const m = look === "holo" ? <meshBasicMaterial color="#d6e6f5" transparent opacity={0.5} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} /> : <meshStandardMaterial color="#c9d1db" metalness={1} roughness={0.25} />;
  return (
    <group position={at}>
      <mesh position={[0, 0, length / 2]} rotation={[Math.PI / 2, 0, 0]}><cylinderGeometry args={[1.5, 1.5, length, 14]} />{m}</mesh>
      <mesh position={[0, 0, -1.2]} rotation={[Math.PI / 2, 0, 0]}><cylinderGeometry args={[2.8, 2.8, 2.4, 20]} />{m}</mesh>
    </group>
  );
}

/** The USB cable from the board out to the computer, for loading the code. */
function UsbCable({ pieces, board, radius, text }: { pieces: Piece[]; board: string; radius: number; text: string }) {
  const p = pieces.find((x) => x.key === board);
  if (!p) return null;
  const from: [number, number, number] = [p.apart[0] - p.size[0] / 2, p.apart[1], p.apart[2]];
  const to: [number, number, number] = [from[0] - radius * 0.45, p.apart[1], p.apart[2] - 8];
  return (
    <>
      <Line points={[from, to]} color="#ffd27a" lineWidth={4} toneMapped={false} />
      <Html position={to} zIndexRange={[30, 0]}><span className="xv-callout under">{text}</span></Html>
    </>
  );
}

/** The glowing stand the product floats over. */
function BaseRing({ radius, z }: { radius: number; z: number }) {
  return (
    <group position={[0, 0, z]}>
      <mesh><ringGeometry args={[radius * 0.98, radius * 1.04, 128]} /><meshBasicMaterial color={ACCENT} toneMapped={false} side={THREE.DoubleSide} /></mesh>
      <mesh><ringGeometry args={[radius * 0.7, radius * 1.25, 128]} /><meshBasicMaterial color={ACCENT} transparent opacity={0.12} side={THREE.DoubleSide} blending={THREE.AdditiveBlending} depthWrite={false} /></mesh>
      <mesh position={[0, 0, -0.5]}><circleGeometry args={[radius * 0.98, 96]} /><meshBasicMaterial color="#0d2a4a" transparent opacity={0.45} side={THREE.DoubleSide} depthWrite={false} /></mesh>
    </group>
  );
}
