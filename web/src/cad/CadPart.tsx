import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { HOLO, HoloMaterial } from "../hologram/look.tsx";
import { HoloLevel, type Look } from "../workspace/models.tsx";
import { CAD } from "./parts.gen.ts";

/**
 * A part drawn from its CAD model: the surfaces of its solids and their true edges, in the part's own frame and in
 * millimetres. "holo" is light, "real" is the colours and metals you see when you open the bag.
 */

interface Surface { mat: string; geo: THREE.BufferGeometry; edges: THREE.BufferGeometry }
const loaded = new Map<string, Promise<Surface[]>>();

/** The surfaces of one part. Each file is read once and kept: the same parts come back in every step. */
export function loadPart(id: string): Promise<Surface[]> {
  let p = loaded.get(id);
  if (!p) {
    p = fetch(`${import.meta.env.BASE_URL}cad/${id}.bin`).then(async (r) => {
      if (!r.ok) throw new Error(`${id}: ${r.status}`);
      const buf = await r.arrayBuffer();
      const pad = (n: number) => Math.ceil(n / 4) * 4;
      return CAD[id].groups.map((g) => {
        const geo = new THREE.BufferGeometry(), edges = new THREE.BufferGeometry();
        const e = g.at + g.v * 12, n = e + g.e * 12, i = n + pad(g.v * 3);
        geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(buf, g.at, g.v * 3), 3));
        geo.setAttribute("normal", new THREE.BufferAttribute(new Int8Array(buf, n, g.v * 3), 3, true));
        geo.setIndex(new THREE.BufferAttribute(g.v > 65535 ? new Uint32Array(buf, i, g.i) : new Uint16Array(buf, i, g.i), 1));
        edges.setAttribute("position", new THREE.BufferAttribute(new Float32Array(buf, e, g.e * 3), 3));
        return { mat: g.mat, geo, edges };
      });
    });
    p.catch(() => loaded.delete(id));
    loaded.set(id, p);
  }
  return p;
}

export function useSurfaces(id: string): Surface[] | null {
  const [s, setS] = useState<Surface[] | null>(null);
  useEffect(() => {
    let live = true;
    setS(null);
    loadPart(id).then((x) => { if (live) setS(x); }, () => { /* the label still names the part */ });
    return () => { live = false; };
  }, [id]);
  return s;
}

/** colour, metalness, roughness of each material in cad/parts.mjs */
const REAL: Record<string, [string, number, number]> = {
  pcbBlue: ["#0c4f9c", 0, 0.42], pcbBlack: ["#15171c", 0, 0.42], pcbRed: ["#b3262c", 0, 0.42], pcbGreen: ["#1f6e3b", 0, 0.42],
  steel: ["#c9d1db", 1, 0.24], shine: ["#eef2f6", 1, 0.12], gold: ["#d8b24a", 1, 0.25], copper: ["#c77d43", 1, 0.35], magnet: ["#33363c", 0.7, 0.35],
  chip: ["#121316", 0, 0.35], plastic: ["#191b1f", 0, 0.55], plasticWhite: ["#eef0ee", 0, 0.45], ceramic: ["#c9ad86", 0, 0.6], rubber: ["#17181a", 0, 0.85], paper: ["#1b1b1c", 0, 0.95],
  servoBlue: ["#2456c4", 0, 0.4], sleeve: ["#1c2b52", 0, 0.4], foil: ["#b9c1cc", 0.7, 0.35], cell: ["#c99a2e", 0.5, 0.35], glass: ["#0a0d14", 0.2, 0.08], screen: ["#9fe8ff", 0, 0.3],
  dome: ["#f3f5f2", 0, 0.35], lens: ["#f7f2e2", 0, 0.12], mark: ["#f4f6fa", 0, 0.6], magnetBox: ["#eef0ee", 0, 0.45], arm: ["#f4f5f4", 0, 0.4], resistor: ["#d9bd8b", 0, 0.6],
  lampRed: ["#c8352f", 0, 0.35], lampGreen: ["#36b463", 0, 0.35], lampBlue: ["#2f6fd6", 0, 0.35], lampAmber: ["#e79a34", 0, 0.35],
  wireRed: ["#d23b3b", 0, 0.5], wireBlack: ["#1b1c20", 0, 0.5], wireBrown: ["#7b4a2b", 0, 0.5], wireOrange: ["#e8842c", 0, 0.5], wireWhite: ["#e9ebee", 0, 0.5],
};
const BAND: Record<string, string> = { black: "#26282d", brown: "#8a5230", red: "#d8392f", orange: "#f08a24", yellow: "#f2cf30", green: "#3aa655", blue: "#2f6fd6", violet: "#8b5bd0", grey: "#8b919b", white: "#f2f4f7", gold: "#d8b24a" };
/** the hologram is one light, except where colour tells you something: pins, wires, lamps */
const HOLO_TINT: Record<string, string> = {
  gold: "#ffd98a", copper: "#ffb98a", wireRed: "#ff6b6b", wireBlack: "#aab6cc", wireBrown: "#d08a55", wireOrange: "#ff9d3c", wireWhite: "#ffffff", mark: "#ffffff", screen: "#d6f6ff",
};
const RAINBOW = ["#ffcf5a", "#ffb347", "#ff8f6b", "#ff6b9d", "#c77dff", "#7aa2ff", "#46e2ff", "#5df0b0", "#b6f36a", "#ffe066", "#ffd166", "#ffc94a"];

export function CadPart({ id, look, glow, bands, act }: {
  id: string; look: Look;
  /** the colour its lights shine in; true: each its own */
  glow?: string | true;
  /** colours of a resistor's bands */
  bands?: string[];
  /** it is doing its job right now: the servo's arm swings, the rest shines */
  act?: boolean;
}) {
  const parts = useSurfaces(id);
  const level = useContext(HoloLevel);
  const spin = CAD[id]?.spin;
  if (!parts) return null;
  return (
    <group>
      {parts.map((p, i) => {
        const led = /^led(\d+)$/.exec(p.mat), band = /^band(\d)$/.exec(p.mat);
        const shine = glow && (led ? (glow === true ? RAINBOW[Number(led[1]) % 12] : glow) : p.mat === "lens" || (act && p.mat === "screen") ? (glow === true ? "#ffd166" : glow) : null);
        const body = <Body key={i} p={p} look={look} shine={shine || null} level={act ? level * 1.35 : level} tint={band ? BAND[bands?.[Number(band[1])] ?? "gold"] : undefined} />;
        return spin && p.mat === spin.mat ? <Swing key={i} at={spin.at} on={!!act}>{body}</Swing> : body;
      })}
    </group>
  );
}

function Body({ p, look, shine, level, tint }: { p: Surface; look: Look; shine: string | null; level: number; tint?: string }) {
  if (look === "holo") {
    const c = shine ?? tint ?? HOLO_TINT[p.mat] ?? HOLO;
    const metal = REAL[p.mat]?.[1] ?? 0;
    return (
      <group>
        <mesh geometry={p.geo}><HoloMaterial color={c} power={(shine ? 1.1 : tint ? 0.9 : 0.34 + metal * 0.2) * level} fill={shine ? 0.8 : tint ? 0.6 : 0.16} scale={90} /></mesh>
        <lineSegments geometry={p.edges}><lineBasicMaterial color={c} transparent opacity={Math.min(0.95, 0.42 * level)} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} /></lineSegments>
      </group>
    );
  }
  if (shine) return <mesh geometry={p.geo}><meshStandardMaterial color={shine} emissive={shine} emissiveIntensity={2.2} toneMapped={false} /></mesh>;
  const [color, metalness, roughness] = REAL[p.mat] ?? ["#f4f4f2", 0, 0.4];
  return <mesh geometry={p.geo}><meshPhysicalMaterial color={tint ?? color} metalness={metalness} roughness={roughness} clearcoat={metalness ? 0 : 0.25} clearcoatRoughness={0.4} side={THREE.DoubleSide} /></mesh>;
}

/** Turns a quarter turn and back about its shaft, the way the code drives the servo. */
function Swing({ at, on, children }: { at: [number, number, number]; on: boolean; children: React.ReactNode }) {
  const g = useRef<THREE.Group>(null);
  const t = useRef(0);
  const reduced = useMemo(() => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches, []);
  useFrame((_, dt) => {
    t.current = on ? t.current + dt : 0;
    if (g.current) g.current.rotation.z = on && !reduced ? (Math.PI / 4) * (1 - Math.cos(t.current * 3)) : 0;
  });
  return <group position={at}><group ref={g}><group position={[-at[0], -at[1], -at[2]]}>{children}</group></group></group>;
}
