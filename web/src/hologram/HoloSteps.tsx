import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { Html, OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import { useI18n } from "../i18n";
import { generalModel } from "./devices.ts";
import { cleanModel, readStep, stepScene, travel, type Act, type HoloModel, type HoloPart } from "./scene.ts";
import "./hologram.css";

const HOLO = "#46e2ff";
const NOW = "#ffd27a";
const LOOP = 3.6; // seconds: move, hold, start again

export interface HoloStep { id: string; text: string; done?: boolean }

/** Models made for a device this visit, so opening the view again doesn't ask again. */
const made = new Map<string, HoloModel>();

/**
 * The device's model: its general shape at once, then one modelled for the device when the server has made it. When a
 * step names a part the model doesn't have, that part is asked for and added; what is already drawn stays put.
 */
function useModel(device: string, words: string[], ask: boolean): { model: HoloModel; check: "waiting" | "ok" | "pro" } {
  const [, redraw] = useState(0);
  const [check, setCheck] = useState<"waiting" | "ok" | "pro">(!ask || made.has(device) ? "ok" : "waiting");
  const general = useMemo(() => generalModel(device), [device]);
  const model = made.get(device) ?? general;
  const tried = useRef(new Set<string>());
  const last = words[words.length - 1] ?? "";
  const known = made.has(device);
  const missing = known && !!last && !readStep(last, model.parts).acts.length;
  useEffect(() => {
    if (!ask || !device) return;
    const key = known ? `${device}|${last}` : device;
    if ((known && !missing) || tried.current.has(key) || tried.current.size >= 6) return;
    tried.current.add(key);
    fetch("/api/hologram", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ device: device.slice(0, 200), words: words.slice(-6).map((x) => x.slice(0, 600)), have: known ? model.parts : [] }),
    }).then((r) => {
      // 422: the safety rules keep people out of this device. Any other answer means they don't.
      if (r.status === 422) setCheck("pro");
      else if (r.ok || r.status === 502 || r.status === 503) setCheck((c) => (c === "pro" ? c : "ok"));
      return r.ok ? r.json() : null;
    }).then((x) => {
      const m = cleanModel(x);
      if (m) { made.set(device, m); redraw((n) => n + 1); }
    }).catch(() => undefined); // the general shape stays
  }, [ask, device, last, known, missing]); // eslint-disable-line react-hooks/exhaustive-deps
  return { model, check };
}

/**
 * The repair steps as a hologram: the device in 3D, the part for this step glowing and moving the way it should go,
 * with the step in words under it. Back and Next look through the steps; a new step from the mechanic takes over.
 */
export function HoloSteps({ device, title, steps, of, at, sample, ask = false, pro = false, words = [], onClose }: {
  device: string;
  title?: string;
  steps: HoloStep[];
  /** how many steps the whole job has, when more are planned than given */
  of?: number;
  /** the step to be on now, 1-based */
  at: number;
  sample?: boolean;
  /** ask the server for a model of this exact device */
  ask?: boolean;
  /** this job belongs to a professional: say so and draw nothing */
  pro?: boolean;
  /** what else is known, like the diagnosis: names parts worth drawing */
  words?: string[];
  onClose?: () => void;
}) {
  const { t, auto } = useI18n();
  const { model, check } = useModel(device, [...words, ...steps.map((s) => s.text)], ask);
  const [n, setN] = useState(at);
  const [apart, setApart] = useState(false);
  const [replay, setReplay] = useState(0);
  useEffect(() => { setN(at); setApart(false); }, [at, steps.length]);
  const total = steps.length;
  const cur = total ? Math.min(Math.max(1, n), total) : 0;
  const step = cur ? steps[cur - 1] : null;
  const scene = useMemo(() => stepScene(steps, cur, model.parts), [steps, cur, model]);
  // never pull a device apart before the server has said its inside is safe to work in
  const pulled = apart || (!step && check === "ok");
  const reduced = useMemo(() => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches, []);
  const go = (k: number) => { setApart(false); setN(Math.min(total, Math.max(1, k))); setReplay((x) => x + 1); };

  // stand back far enough for the device and everything that comes off it in this step
  const frame = useMemo(() => {
    const box = new THREE.Box3();
    for (const p of model.parts) {
      const r = Math.max(...p.size) / 2;
      const c = new THREE.Vector3(...p.position);
      box.expandByPoint(c.clone().addScalar(r)).expandByPoint(c.clone().subScalar(r));
      const moves = pulled || scene.gone.includes(p.name) || scene.acts.some((a) => a.name === p.name && (a.act === "off" || a.act === "on"));
      if (moves) {
        c.add(new THREE.Vector3(...p.out));
        box.expandByPoint(c.clone().addScalar(r * 0.6)).expandByPoint(c.clone().subScalar(r * 0.6));
      }
    }
    const s = box.getBoundingSphere(new THREE.Sphere());
    return { c: s.center.toArray() as [number, number, number], d: Math.max(2, s.radius * 2.5), floor: box.min.y };
  }, [model, pulled, scene]);

  if (pro || check === "pro") {
    return (
      <section className="holo holo-pro" aria-label={t("holo.title")}>
        <b>{auto(title || device)}</b>
        <p>{t("holo.pro")}</p>
      </section>
    );
  }
  return (
    <section className="holo" aria-label={t("holo.title")}>
      <div className="holo-head">
        <div>
          <span className="holo-k">{sample ? t("xv.example") : t("holo.title")}</span>
          <b>{auto(title || device)}</b>
        </div>
        <div className="holo-tools">
          {step && <button aria-pressed={apart} className={apart ? "on" : ""} onClick={() => setApart((x) => !x)}>{apart ? t("xv.together") : t("xv.apart")}</button>}
          {onClose && <button aria-label={t("ws.close")} title={t("ws.close")} onClick={onClose}>×</button>}
        </div>
      </div>
      <div className="holo-view">
        <Canvas dpr={[1, 1.75]} camera={{ fov: 38, near: 0.05, far: 100, position: [3, 3, 5] }} gl={{ alpha: true, antialias: true }}>
          <Frame target={frame.c} distance={frame.d} />
          {model.parts.map((p, i) => (
            <Part key={p.name} side={i % 2 ? "r" : "l"} part={p} label={auto(p.label)} loop={`${cur}:${replay}`} pulled={pulled} reduced={reduced}
              act={pulled ? null : scene.acts.find((a) => a.name === p.name)?.act ?? null}
              near={!pulled && scene.near.includes(p.name)} gone={!pulled && scene.gone.includes(p.name)}
              quiet={!pulled && scene.acts.length > 0} />
          ))}
          <group position={[frame.c[0], frame.floor - 0.12, frame.c[2]]} rotation={[-Math.PI / 2, 0, 0]}>
            <mesh><ringGeometry args={[1.5, 1.56, 96]} /><meshBasicMaterial color={HOLO} transparent opacity={0.8} side={THREE.DoubleSide} toneMapped={false} /></mesh>
            <mesh><ringGeometry args={[1.1, 1.9, 96]} /><meshBasicMaterial color={HOLO} transparent opacity={0.08} side={THREE.DoubleSide} blending={THREE.AdditiveBlending} depthWrite={false} /></mesh>
          </group>
          <OrbitControls makeDefault enablePan={false} minDistance={1} maxDistance={20} />
        </Canvas>
        <span className="holo-note">{model.source === "general" ? t("holo.general") : t("holo.modelled")}</span>
      </div>
      <div className="holo-step" aria-live="polite">
        {step ? (
          <>
            <span className="holo-n">{t("gd.stepOf", { n: cur, total: Math.max(total, of ?? 0) })}{step.done ? " ✓" : ""}</span>
            <p>{auto(step.text)}</p>
            <div className="holo-nav">
              <button disabled={cur <= 1} onClick={() => go(cur - 1)}>‹ {t("ws.step.back")}</button>
              <button onClick={() => { setApart(false); setReplay((x) => x + 1); }}>{t("holo.replay")}</button>
              <button className="go" disabled={cur >= total} onClick={() => go(cur + 1)}>{t("ws.step.next")} ›</button>
            </div>
          </>
        ) : <p>{t("holo.waiting")}</p>}
      </div>
    </section>
  );
}

/** Points the camera at the scene when what needs to be in view changes; dragging still works in between. */
function Frame({ target, distance }: { target: [number, number, number]; distance: number }) {
  const key = `${target.map((x) => x.toFixed(2))}|${distance.toFixed(2)}`;
  const did = useRef("");
  useFrame(({ camera, controls, size }) => {
    const want = `${key}|${size.width}x${size.height}`;
    const c = controls as unknown as { target: THREE.Vector3; update: () => void } | null;
    if (did.current === want || !c || !size.height) return;
    did.current = want;
    const d = distance * Math.max(1, 1.15 / (size.width / size.height));
    c.target.set(...target);
    camera.position.set(...target).add(new THREE.Vector3(0.62, 0.55, 1).normalize().multiplyScalar(d));
    c.update();
  });
  return null;
}

function geometryFor(p: HoloPart): THREE.BufferGeometry {
  const [a = 1, b = a, c = a] = p.size;
  switch (p.shape) {
    case "cylinder": return new THREE.CylinderGeometry(a / 2, b / 2, c, 40);
    case "sphere": return new THREE.SphereGeometry(a / 2, 24, 14);
    case "torus": return new THREE.TorusGeometry(a / 2, p.size[1] ?? a * 0.05, 10, 56);
    default: return new THREE.BoxGeometry(a, b, c);
  }
}

function Part({ part, side, label, act, near, gone, quiet, pulled, loop, reduced }: {
  part: HoloPart; /** pulled apart, the names go left and right in turn so they stay readable */ side: "l" | "r"; label: string; act: Act | null; near: boolean; gone: boolean; quiet: boolean; pulled: boolean; loop: string; reduced: boolean;
}) {
  const g = useRef<THREE.Group>(null);
  const fill = useRef<THREE.MeshBasicMaterial>(null);
  const start = useRef(-1);
  const pull = useRef(0);
  const geo = useMemo(() => geometryFor(part), [part]);
  const edges = useMemo(() => new THREE.EdgesGeometry(geo, 24), [geo]);
  useEffect(() => () => { geo.dispose(); edges.dispose(); }, [geo, edges]);
  useEffect(() => { start.current = -1; }, [loop, act]);
  const color = act ? NOW : HOLO;
  const strength = act ? 0.5 : near ? 0.34 : gone ? 0.05 : quiet ? 0.07 : 0.2;

  useFrame(({ clock }, dt) => {
    if (!g.current) return;
    if (start.current < 0) start.current = clock.elapsedTime;
    const s = (clock.elapsedTime - start.current) % LOOP;
    const raw = reduced ? 1 : Math.min(1, s / (LOOP * 0.55));
    const k = act === "press" ? (reduced ? 0.5 : (s / LOOP) * 2 % 1) : raw * raw * (3 - 2 * raw);
    pull.current += ((pulled ? 1 : 0) - pull.current) * (reduced ? 1 : Math.min(1, dt * 5));
    const far = Math.max(pull.current, travel(act, gone, k));
    const at = act === "press" ? travel(act, gone, k) : far;
    g.current.position.set(part.position[0] + part.out[0] * at, part.position[1] + part.out[1] * at, part.position[2] + part.out[2] * at);
    // turning: about the part's own long axis; cleaning: a small back-and-forth
    g.current.rotation.set(...part.rotation);
    if (act === "turn" && !reduced) g.current.rotateY(-(s / LOOP) * Math.PI * 2);
    if (act === "clean" && !reduced) g.current.position.x += Math.sin(s * 7) * 0.05;
    if (fill.current) fill.current.opacity = strength * (act || near ? 0.8 + 0.2 * Math.sin(clock.elapsedTime * 4) : 1);
  });

  return (
    <>
      <group ref={g} position={part.position} rotation={part.rotation}>
        <mesh geometry={geo}><meshBasicMaterial ref={fill} color={color} transparent opacity={strength} side={THREE.DoubleSide} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} /></mesh>
        <lineSegments geometry={edges}><lineBasicMaterial color={color} transparent opacity={act ? 1 : near ? 0.85 : gone ? 0.18 : quiet ? 0.28 : 0.7} toneMapped={false} /></lineSegments>
        {(act || near || pulled) && (
          <Html center zIndexRange={[20, 0]} style={{ pointerEvents: "none" }}>
            <span className={`holo-tag${act ? " now" : pulled ? ` ${side}` : ""}`}>{label}</span>
          </Html>
        )}
      </group>
      {(act === "off" || act === "on") && <Way part={part} back={act === "on"} />}
    </>
  );
}

/** The arrow for the way a part goes: off the device, or back onto it. */
function Way({ part, back }: { part: HoloPart; back: boolean }) {
  const { from, quat, len } = useMemo(() => {
    const out = new THREE.Vector3(...part.out);
    const home = new THREE.Vector3(...part.position);
    const l = out.length();
    const dir = out.clone().normalize().multiplyScalar(back ? -1 : 1);
    return { from: back ? home.clone().add(out) : home, quat: new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), l ? dir : new THREE.Vector3(0, 1, 0)), len: l };
  }, [part, back]);
  if (len < 0.05) return null;
  return (
    <group position={from} quaternion={quat}>
      <mesh position={[0, len / 2, 0]}><cylinderGeometry args={[0.012, 0.012, len, 8]} /><meshBasicMaterial color={NOW} transparent opacity={0.75} toneMapped={false} /></mesh>
      <mesh position={[0, len, 0]}><coneGeometry args={[0.06, 0.16, 18]} /><meshBasicMaterial color={NOW} toneMapped={false} /></mesh>
    </group>
  );
}
