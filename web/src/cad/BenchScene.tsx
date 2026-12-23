import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { Html, Line } from "@react-three/drei";
import * as THREE from "three";
import { HOLO, HoloMaterial } from "../hologram/look.tsx";
import { HoloLevel, type Look } from "../workspace/models.tsx";
import { GLOW } from "../workspace/steps3d.ts";
import { BB_H, bands, railXs, rowX, type Bench, type BenchMove, type Breadboard, type Run, type Spot } from "./bench.ts";
import { CadPart } from "./CadPart.tsx";
import type { Vec } from "./types.ts";

/** What the desk shows: the moves already made, the one to make now, and, when trying it out, the signal on its way. */
export interface BenchNow {
  done: BenchMove[];
  now: BenchMove | null;
  /** trying it out: which parts are at work, and the wires (checker's numbers) carrying the signal, with its direction */
  live?: { parts: string[]; wires: { n: number; toBoard: boolean }[]; glow?: string };
}

const HOUSING = 14;
const v3 = (v: Vec) => new THREE.Vector3(...v);

/** The path a jumper takes: straight out of each end, then over in a soft arc. */
export function path(a: Spot, b: Spot): THREE.Vector3[] {
  const out = (s: Spot) => {
    const d = v3(s.dir).normalize(), hard = s.kind === "solder" || s.kind === "lead" ? 0.6 : s.kind === "hole" || s.kind === "rail" ? HOUSING + 2 : HOUSING - 6;
    return { p: v3(s.at).addScaledVector(d, hard), d };
  };
  const A = out(a), B = out(b), far = A.p.distanceTo(B.p);
  const reach = (d: THREE.Vector3) => (d.z < -0.5 ? 5 : Math.min(46, Math.max(10, far * 0.42)));
  return new THREE.CubicBezierCurve3(A.p, A.p.clone().addScaledVector(A.d, reach(A.d)), B.p.clone().addScaledVector(B.d, reach(B.d)), B.p).getPoints(36);
}

export function BenchScene({ bench, state, look, reduced, compact }: { bench: Bench; state: BenchNow; look: Look; reduced: boolean; compact: boolean }) {
  const { done, now, live } = state;
  const active = new Set(live ? live.parts : now?.about ?? []);
  const seated = done.some((m) => m.prep === "seat" || m.prep === "stand") || !!now;
  const level = (uid: string) => (active.has(uid) ? 2 : 0.55);
  const carrying = new Map(live?.wires.map((w) => [w.n, w]) ?? []);
  const labels = useMemo(() => {
    if (!now) return [];
    // one label per place, however many wires meet there
    const all = now.runs.flatMap((r) => [r.a, r.b]);
    return all.filter((s, i) => all.findIndex((t) => t.at.join() === s.at.join()) === i);
  }, [now]);
  return (
    <group>
      <BreadboardModel bb={bench.bb} look={look} dim={!!live} />
      {seated && bench.parts.map((p) => {

        const works = !!live && active.has(p.uid);
        return (
          <Drop key={p.uid} on={now?.prep === "seat" && p.uid === now.about[0] && !reduced} at={p.pos}>
            <group rotation={[0, 0, (p.turn * Math.PI) / 180]}>
              <HoloLevel.Provider value={level(p.uid)}><CadPart id={p.id} look={look} glow={works ? live?.glow ?? "#ffd166" : undefined} act={works} /></HoloLevel.Provider>
            </group>
          </Drop>
        );
      })}
      {done.map((m, i) => m.runs.map((r, k) => <RunModel key={`d${i}.${k}`} r={r} look={look} now={false} carry={carrying.get(m.n) ?? null} faint={!!live && !carrying.has(m.n)} reduced={reduced} />))}
      {now?.runs.map((r, k) => <RunModel key={`n${now.n}.${now.prep ?? ""}.${k}`} r={r} look={look} now carry={null} faint={false} reduced={reduced} />)}
      {labels.map((s) => <EndLabel key={s.at.join()} s={s} compact={compact} reduced={reduced} />)}
    </group>
  );
}

/** The board comes down into its holes. */
function Drop({ on, at, children }: { on: boolean; at: Vec; children: React.ReactNode }) {
  const g = useRef<THREE.Group>(null);
  const t = useRef(0);
  useEffect(() => { t.current = 0; }, [on]);
  useFrame((_, dt) => {
    if (!g.current) return;
    t.current += dt;
    const k = on ? Math.max(0, 1 - Math.min(1, ((t.current % 4) - 0.5) / 1.2)) : 0;
    g.current.position.set(at[0], at[1], at[2] + Math.min(1, k) ** 2 * 26);
  });
  return <group ref={g} position={at}>{children}</group>;
}

/** The breadboard, with every hole, letter and row number where it is on the real one. */
function BreadboardModel({ bb, look, dim }: { bb: Breadboard; look: Look; dim: boolean }) {
  const tex = useMemo(() => {
    const k = bb.rows === 30 ? 20 : 12;
    const c = document.createElement("canvas");
    c.width = Math.round(bb.w * k); c.height = Math.round(bb.h * k);
    const g = c.getContext("2d")!;
    const X = (x: number) => (x + bb.w / 2) * k, Y = (y: number) => (bb.h / 2 - y) * k;
    const holo = look === "holo";
    g.fillStyle = holo ? "#02060d" : "#f3f3ee"; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = holo ? "#01030a" : "#dcdcd4"; g.fillRect(0, Y(1.6), c.width, 3.2 * k);
    const hole = (x: number, y: number) => {
      const r = 0.62 * k;
      g.fillStyle = holo ? "#1d6f96" : "#2a2b2e"; g.fillRect(X(x) - r, Y(y) - r, r * 2, r * 2);
      if (holo) { g.fillStyle = "#02060d"; g.fillRect(X(x) - r * 0.6, Y(y) - r * 0.6, r * 1.2, r * 1.2); }
    };
    const ys = [-13.97, -11.43, -8.89, -6.35, -3.81, 3.81, 6.35, 8.89, 11.43, 13.97];
    for (let row = 1; row <= bb.rows; row++) for (const y of ys) hole(rowX(bb, row), y);
    for (const x of railXs(bb)) for (const y of [21.59, 19.05, -19.05, -21.59]) hole(x, y);
    // the rails' stripes run outside each pair, red by the + holes and blue by the − holes
    const line = (y: number, col: string) => { g.fillStyle = col; g.fillRect(X(-bb.w / 2 + 2.5), Y(y) - 0.16 * k, (bb.w - 5) * k, 0.32 * k); };
    const red = holo ? "#ff5a5a" : "#d23b3b", blue = holo ? "#5a9bff" : "#2f6fd6";
    line(23.6, red); line(17.1, blue); line(-17.1, red); line(-23.6, blue);
    g.textAlign = "center"; g.textBaseline = "middle";
    const text = (s: string, x: number, y: number, mm: number, col: string) => { g.fillStyle = col; g.font = `700 ${mm * k}px system-ui, sans-serif`; g.fillText(s, X(x), Y(y)); };
    const ink = holo ? "#8fdcff" : "#55585f";
    for (let row = 1; row <= bb.rows; row++) if (row === 1 || row % 5 === 0) { text(String(row), rowX(bb, row), 15.75, 1.5, ink); text(String(row), rowX(bb, row), -15.75, 1.5, ink); }
    [..."abcdefghij"].forEach((l, i) => { text(l, -bb.w / 2 + 1.8, ys[i], 1.8, ink); text(l, bb.w / 2 - 1.8, ys[i], 1.8, ink); });
    for (const x of [-bb.w / 2 + 1.3, bb.w / 2 - 1.3]) { text("+", x, 21.59, 2.4, red); text("−", x, 19.05, 2.4, blue); text("+", x, -19.05, 2.4, red); text("−", x, -21.59, 2.4, blue); }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    return t;
  }, [bb, look]);
  useEffect(() => () => tex.dispose(), [tex]);
  const box = useMemo(() => new THREE.BoxGeometry(bb.w, bb.h, BB_H), [bb]);
  useEffect(() => () => box.dispose(), [box]);
  return (
    <group>
      <mesh geometry={box} position={[0, 0, -BB_H / 2 - 0.02]}>{look === "holo" ? <HoloMaterial power={dim ? 0.25 : 0.4} fill={0.1} scale={90} /> : <meshPhysicalMaterial color="#efefe9" roughness={0.6} />}</mesh>
      {look === "holo" && <lineSegments position={[0, 0, -BB_H / 2]}><edgesGeometry args={[box]} /><lineBasicMaterial color={HOLO} transparent opacity={0.5} blending={THREE.AdditiveBlending} depthWrite={false} /></lineSegments>}
      <mesh position={[0, 0, 0.01]}><planeGeometry args={[bb.w, bb.h]} />
        {look === "holo" ? <meshBasicMaterial map={tex} transparent opacity={dim ? 0.45 : 0.9} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} /> : <meshStandardMaterial map={tex} roughness={0.7} />}
      </mesh>
    </group>
  );
}

function RunModel({ r, look, now, carry, faint, reduced }: { r: Run; look: Look; now: boolean; carry: { toBoard: boolean } | null; faint: boolean; reduced: boolean }) {
  if (r.kind === "wire") return <Jumper r={r} look={look} now={now} carry={carry} faint={faint} reduced={reduced} />;
  const a = v3(r.a.at), b = v3(r.b.at), mid = a.clone().add(b).multiplyScalar(0.5);
  const z = r.kind === "resistor" ? 3.2 : 4.5;
  const turn = Math.atan2(b.y - a.y, b.x - a.x);
  const inner = r.kind === "resistor" ? 3.1 : 1.75;
  const leg = (from: THREE.Vector3, s: 1 | -1): [number, number, number][] => {
    const end = new THREE.Vector3(mid.x + Math.cos(turn) * inner * s, mid.y + Math.sin(turn) * inner * s, z);
    return r.kind === "resistor" ? [[from.x, from.y, -4], [from.x, from.y, z], [end.x, end.y, end.z]] : [[from.x, from.y, -4], [from.x, from.y, 1.5], [end.x, end.y, z]];
  };
  return (
    <group>
      <Line points={leg(a, -1)} color={look === "holo" ? "#d6e6f5" : "#b9c1cc"} lineWidth={now ? 2.4 : 1.6} transparent opacity={faint ? 0.25 : 1} toneMapped={false} />
      <Line points={leg(b, 1)} color={look === "holo" ? "#d6e6f5" : "#b9c1cc"} lineWidth={now ? 2.4 : 1.6} transparent opacity={faint ? 0.25 : 1} toneMapped={false} />
      <group position={[mid.x, mid.y, z]} rotation={[0, 0, turn]}>
        <HoloLevel.Provider value={now ? 2 : faint ? 0.3 : 0.8}><CadPart id={r.kind} look={look} bands={r.kind === "resistor" ? bands(r.ohms) : undefined} /></HoloLevel.Provider>
      </group>
    </group>
  );
}

function Jumper({ r, look, now, carry, faint, reduced }: { r: Extract<Run, { kind: "wire" }>; look: Look; now: boolean; carry: { toBoard: boolean } | null; faint: boolean; reduced: boolean }) {
  const pts = useMemo(() => path(r.a, r.b), [r]);
  const geo = useMemo(() => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 48, now || carry ? 0.8 : 0.55, 8), [pts, now, carry]);
  useEffect(() => () => geo.dispose(), [geo]);
  const c = GLOW[r.colour] ?? HOLO;
  const bead = useRef<THREE.Group>(null);
  const t = useRef(0);
  const curve = useMemo(() => new THREE.CatmullRomCurve3(pts), [pts]);
  const moving = now || !!carry;
  useFrame((_, dt) => {
    if (!bead.current || !moving) return;
    t.current = (t.current + dt * (carry ? 1.1 : 0.55)) % 1;
    bead.current.children.forEach((b, i) => {
      const k = (t.current + i / bead.current!.children.length) % 1;
      curve.getPoint(carry && !carry.toBoard ? 1 - k : k, b.position);
    });
  });
  return (
    <group>
      <mesh geometry={geo}>{look === "holo"
        ? <meshBasicMaterial color={c} transparent opacity={moving ? 0.95 : faint ? 0.1 : 0.3} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
        : <meshPhysicalMaterial color={c} roughness={0.5} transparent opacity={faint ? 0.35 : 1} />}</mesh>
      {[r.a, r.b].map((s, i) => <WireEnd key={i} s={s} colour={c} look={look} strong={moving} faint={faint} />)}
      {moving && !reduced && (
        <group ref={bead}>{Array.from({ length: carry ? 5 : 3 }, (_, i) => <mesh key={i}><sphereGeometry args={[carry ? 1.7 : 1.3, 12, 8]} /><meshBasicMaterial color="#ffffff" toneMapped={false} /></mesh>)}</group>
      )}
    </group>
  );
}

const UP = new THREE.Vector3(0, 0, 1);
/** What is on the end of the wire: a plug in a hole, a socket on a pin, or a drop of solder. */
function WireEnd({ s, colour, look, strong, faint }: { s: Spot; colour: string; look: Look; strong: boolean; faint: boolean }) {
  const q = useMemo(() => new THREE.Quaternion().setFromUnitVectors(UP, v3(s.dir).normalize()), [s]);
  if (s.kind === "solder" || s.kind === "lead") return <mesh position={s.at}><sphereGeometry args={[1.1, 14, 10]} /><meshBasicMaterial color={look === "holo" ? "#e8f3ff" : "#cfd6de"} transparent opacity={faint ? 0.3 : 1} toneMapped={false} /></mesh>;
  const hole = s.kind === "hole" || s.kind === "rail";
  // a socket covers 6 mm of the pin; a plug's housing stands on the breadboard with its pin inside
  const at = hole ? 2 + HOUSING / 2 : HOUSING / 2 - 6;
  return (
    <group position={s.at} quaternion={q}>
      <mesh position={[0, 0, at]}><boxGeometry args={[2.4, 2.4, HOUSING]} />{look === "holo" ? <HoloMaterial color={colour} power={strong ? 1.1 : faint ? 0.12 : 0.28} fill={0.4} scale={90} /> : <meshPhysicalMaterial color="#1c1d21" roughness={0.6} />}</mesh>
      {hole && <mesh position={[0, 0, -1]}><boxGeometry args={[0.64, 0.64, 6]} />{look === "holo" ? <HoloMaterial color="#ffd98a" power={strong ? 1.2 : 0.4} fill={0.5} scale={90} /> : <meshStandardMaterial color="#d8b24a" metalness={1} roughness={0.25} />}</mesh>}
    </group>
  );
}

/** A name at the exact place, on a line that clears the plug. */
function EndLabel({ s, compact, reduced }: { s: Spot; compact: boolean; reduced: boolean }) {
  const ring = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => { if (ring.current && !reduced) ring.current.scale.setScalar(1 + 0.18 * Math.sin(clock.elapsedTime * 4)); });
  const name = s.kind === "hole" ? s.text.replace("hole ", "") : s.kind === "rail" ? (s.net === "rail GND" ? "− GND" : s.net === "rail 5V" ? "+ 5V" : "+ 3.3V") : s.net.slice(s.net.indexOf(".") + 1);
  const board = s.kind === "hole" || s.kind === "rail";
  return (
    <group position={s.at}>
      {board && <mesh ref={ring} position={[0, 0, 0.4]}><ringGeometry args={[1.7, 2.3, 32]} /><meshBasicMaterial color="#ffffff" transparent opacity={0.9} side={THREE.DoubleSide} depthWrite={false} toneMapped={false} /></mesh>}
      <Html position={[0, 0, 1]} zIndexRange={[30, 0]} style={{ pointerEvents: "none" }}><span className={`xv-pin holo-tag${board ? " hole" : ""}${compact ? " small" : ""}`}>{name}</span></Html>
    </group>
  );
}
