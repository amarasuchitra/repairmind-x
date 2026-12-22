import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { ContactShadows, Environment, Html, Lightformer, Line, OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import { useI18n } from "../i18n";
import type { Project } from "../build/project.ts";
import type { Report } from "../build/engine.ts";
import { buildShell, halfMesh, type ShellSpec } from "../sim/shell.ts";
import { at, explode, shapeLabel, type Piece } from "./explode.ts";
import { HoloLevel, PartModel, ShellHalf, type Look } from "./models.tsx";
import { Glow, Projector } from "../hologram/look.tsx";
import { GLOW, buildStage, move, type BuildMove, type BuildStage } from "./steps3d.ts";

const ACCENT = "#46e2ff";

/**
 * The product pulled apart in 3D: the two halves of its body and every part inside on its own level, each with a
 * label on a leader line, over a glowing base ring. Tap a label to ask the assistant about that part.
 */
export function Exploded({ project, body, sample, onAsk, report, step, onStep }: {
  project: Project;
  body: { spec: ShellSpec; source: string };
  /** an example, not the person's own project: says so on the view */
  sample?: boolean;
  onAsk?: (label: string) => void;
  /** with the report and a step, the view acts the build steps out one at a time */
  report?: Report;
  step?: number;
  onStep?: (n: number) => void;
}) {
  const { t, auto } = useI18n();
  const [apart, setApart] = useState(true);
  const [spin, setSpin] = useState(false);
  const [look, setLook] = useState<Look>("holo");
  const [wire, setWire] = useState(1);
  const [guided, setGuided] = useState(true);
  const [replay, setReplay] = useState(0);
  const [resetN, setResetN] = useState(0);
  const [view, setView] = useState({ w: 800, h: 600 });
  const compact = view.w < 560;
  const box = useRef<HTMLDivElement>(null);
  const shape = shapeLabel(body.source);
  const layout = useMemo(() => explode(project, body.spec, shape), [project, body.spec, shape]);
  const total = report?.steps.length ?? 0;
  const at: BuildMove = { step: Math.min(Math.max(1, step ?? 1), Math.max(1, total)), wire };
  const stage = useMemo<BuildStage | null>(() => (guided && report && total ? buildStage(report, layout.pieces, at) : null), [guided, report, total, layout, at.step, at.wire]);
  const go = (dir: 1 | -1) => {
    if (!report) return;
    const next = move(report, at, dir);
    setWire(next.wire || 1);
    if (next.step !== at.step) onStep?.(next.step);
  };
  // another step chosen elsewhere (the step card, or the assistant) starts at its first wire
  const own = useRef(at.step);
  useEffect(() => {
    if (Math.abs(at.step - own.current) !== 1) setWire(1);
    own.current = at.step;
  }, [at.step]);
  const now = report?.steps[at.step - 1];
  const open = stage ? stage.pose !== "together" : apart;
  const shell = useMemo(() => buildShell(body.spec, 96), [body.spec]);
  const front = useMemo(() => halfMesh(shell, 1), [shell]);
  const back = useMemo(() => halfMesh(shell, -1), [shell]);
  const reduced = useMemo(() => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches, []);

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
  // in a step, come in close on the pieces it is about
  const focus = useMemo(() => {
    if (!stage) return null;
    const world = (p: Piece) => { const [x, y, z] = stage.pose === "apart" ? p.apart : p.home; return new THREE.Vector3(x, z - mid, -y); };
    if (stage.pose === "together" && !stage.lift.length) return { c: new THREE.Vector3(0, -mid, 0), d: layout.radius * 5 };
    const pts = layout.pieces.filter((p) => stage.active.includes(p.key)).map(world);
    if (stage.pose !== "apart" || !pts.length) return { c: new THREE.Vector3(), d: cam.d };
    const b = new THREE.Box3().setFromPoints(pts);
    const r = b.min.distanceTo(b.max) / 2 + (pts.length > 1 ? 34 : 46);
    const narrow = Math.max(1, 1.5 / (view.w / Math.max(1, view.h)));
    return { c: b.getCenter(new THREE.Vector3()), d: Math.min(cam.d, (r / Math.tan((18 * Math.PI) / 180)) * narrow) };
  }, [stage, layout, mid, cam, view]);
  const label = (p: Piece) => (p.id ? auto(p.label) : p.kind === "shellTop" ? t("xv.top", { shape: auto(shape) }) : t("xv.bottom", { shape: auto(shape) }));

  return (
    <div className="xv">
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
        <group rotation={[-Math.PI / 2, 0, 0]} position={[0, -mid, 0]}>
          {layout.pieces.map((p, i) => (
            <Moving key={p.key} piece={p} apart={open || !!stage?.lift.includes(p.key)} instant={reduced} loop={stage?.pose === "assemble" ? replay : null}>
              <HoloLevel.Provider value={!stage ? 1 : stage.active.includes(p.key) ? (stage.active.length > 3 ? 1.2 : 2.2) : 0.3}>
              {p.kind === "shellTop" || p.kind === "shellBottom"
                ? <ShellHalf tris={p.kind === "shellTop" ? front : back} look={look} top={p.kind === "shellTop"} />
                : <PartModel piece={p} look={look} lit />}
              </HoloLevel.Provider>
              {(stage ? stage.active.length <= 3 && stage.active.includes(p.key) : apart) && (
                <Callout piece={p} n={i + 1} radius={layout.radius} near={!!stage} compact={compact && !stage} text={label(p)}
                  onClick={onAsk ? () => onAsk(label(p)) : undefined} />
              )}
            </Moving>
          ))}
          {/* put together, the lights inside glow through the frosted shell like the real night light */}
          {stage && stage.wires.map((w, i) => <WireRun key={i} pieces={layout.pieces} w={w} reduced={reduced} />)}
          {stage?.usb && <UsbCable pieces={layout.pieces} board={stage.usb} radius={layout.radius} text={t("xv.usb")} />}
          {!open && look === "real" && <pointLight position={[0, 0, 0]} color="#ffc977" intensity={3} distance={layout.radius * 3} decay={1} />}
          {look === "real" && <BaseRing radius={layout.radius} z={ringZ} />}
        </group>
        {look === "real" && <ContactShadows position={[0, ringZ - mid + 0.5, 0]} scale={layout.radius * 3.2} blur={2.4} far={s} opacity={0.55} resolution={512} color="#000814" />}
        {look === "holo" && <><Projector radius={layout.radius} y={ringZ - mid} height={layout.radius * 1.7} /><Glow /></>}
        <Focus on={stage ? focus : null} home={cam.pos} step={`${at.step}:${at.wire}:${guided}`} instant={reduced} />
        <OrbitControls makeDefault enablePan={false} autoRotate={spin} autoRotateSpeed={0.8} minDistance={s * 0.5} maxDistance={cam.d * 2.5} target={[0, 0, 0]} />
      </Canvas>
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
        <button onClick={() => { setSpin(false); setResetN((n) => n + 1); }} title={t("xv.reset")}>
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="M4 9V4h5M20 15v5h-5M4 4l6 6M20 20l-6-6" /></svg>
          <span>{t("xv.reset")}</span>
        </button>
      </div>

      <div className="xv-name">
        <span className="xv-kicker">{sample ? t("xv.example") : t("xv.yours")}</span>
        <b>{auto(project.name || t("xv.untitled"))}</b>
      </div>

      {stage && now && (
        <div className="xv-guide" role="group" aria-label={t("xv.steps")}>
          <div className="xv-guide-text" aria-live="polite">
            <span className="xv-kicker">{t("gd.stepOf", { n: at.step, total })}{stage.wire ? ` · ${t("xv.wireOf", { n: stage.wire.n, total: stage.wireCount })}` : ""}</span>
            {stage.wire
              ? <b><i className="xv-wire" style={{ background: GLOW[stage.wire.colour] ?? ACCENT }} aria-hidden />{stage.wire.from} → {stage.wire.to} <small>{t("xv.wireHow", { colour: auto(stage.wire.colour) })}{stage.wire.via ? ` · ${auto(stage.wire.via)}` : ""}</small></b>
              : <b>{auto(now.title)}</b>}
            {stage.wire?.n === 1 && <small>{t("xv.powerOff")}</small>}
          </div>
          <div className="xv-guide-nav">
            <button disabled={at.step === 1 && (!stage.wire || stage.wire.n === 1)} onClick={() => go(-1)}>‹ {t("ws.step.back")}</button>
            {stage.pose === "assemble" && <button onClick={() => setReplay((x) => x + 1)}>{t("holo.replay")}</button>}
            <button className="go" disabled={at.step === total} onClick={() => go(1)}>{stage.wire && stage.wire.n < stage.wireCount ? t("xv.nextWire") : t("ws.step.next")} ›</button>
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

function Callout({ piece, n, radius, near, compact, text, onClick }: {
  piece: Piece; n: number; radius: number; /** close in on a step: the label sits right by its piece */ near: boolean; compact: boolean; text: string; onClick?: () => void;
}) {
  // the line runs out sideways from the piece to a point past the body's edge, at the piece's own level
  const reach = compact ? 0 : near ? piece.side * (piece.size[0] / 2 + 6) : piece.side * (radius * 0.95 + 26) - piece.apart[0];
  const end: [number, number, number] = [reach, 0, 0];
  return (
    <>
      {!compact && <Line points={[[0, 0, 0], end]} color={ACCENT} lineWidth={1.2} transparent opacity={0.75} />}
      <Html position={end} zIndexRange={[30, 0]} style={{ pointerEvents: "auto" }}>
        <button className={`xv-callout${compact ? " num" : ""}${piece.side < 0 ? " left" : ""}`} onClick={onClick} tabIndex={-1} aria-hidden={compact || undefined}>
          {compact ? <b>{n}</b> : <><i aria-hidden />{text}</>}
        </button>
      </Html>
    </>
  );
}

/** Eases the camera to what the step is about; once there, dragging and zooming are the person's. */
function Focus({ on, home, step, instant }: { on: { c: THREE.Vector3; d: number } | null; home: [number, number, number]; step: string; instant: boolean }) {
  const left = useRef(0);
  const first = useRef(true);
  useEffect(() => { left.current = 1; }, [step, on?.d]);
  useFrame(({ camera, controls }, dt) => {
    const c = controls as unknown as { target: THREE.Vector3; update: () => void } | null;
    if (!c || left.current <= 0) return;
    left.current -= dt;
    const target = on?.c ?? new THREE.Vector3();
    const pos = new THREE.Vector3(...home);
    if (on) pos.normalize().multiplyScalar(on.d).add(target);
    const k = instant || first.current || left.current <= 0 ? 1 : Math.min(1, dt * 6);
    first.current = false;
    c.target.lerp(target, k);
    camera.position.lerp(pos, k);
    c.update();
  });
  return null;
}

const spot = (p: Piece): [number, number, number] => p.apart;

/** One wire between two parts, drawn as a curve that bows out so it doesn't hide behind them. The one to fit now runs. */
function WireRun({ pieces, w, reduced }: { pieces: Piece[]; w: BuildStage["wires"][number]; reduced: boolean }) {
  const line = useRef<{ material: { dashOffset: number } }>(null);
  const a = pieces.find((p) => p.key === w.from), b = pieces.find((p) => p.key === w.to);
  const pts = useMemo(() => {
    if (!a || !b) return null;
    const p = new THREE.Vector3(...spot(a)), q = new THREE.Vector3(...spot(b));
    const mid = p.clone().add(q).multiplyScalar(0.5);
    const bow = Math.max(24, p.distanceTo(q) * 0.45);
    return new THREE.QuadraticBezierCurve3(p, mid.add(new THREE.Vector3(bow, -bow * 0.6, 0)), q).getPoints(40);
  }, [a, b]);
  useFrame((_, dt) => { if (w.now && !reduced && line.current) line.current.material.dashOffset -= dt * 22; });
  if (!pts) return null;
  const c = GLOW[w.colour] ?? ACCENT;
  return w.now
    ? <Line ref={line as never} points={pts} color={c} lineWidth={4.5} dashed dashSize={9} gapSize={4} toneMapped={false} />
    : <Line points={pts} color={c} lineWidth={1.4} transparent opacity={0.3} toneMapped={false} />;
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
