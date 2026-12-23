/**
 * How the hologram is lit, shared by the repair and the build views: light that gathers at the edges and thins out
 * where you look straight through, fine scan lines drifting up, a projector underneath with its beam and floating
 * dust, and a soft glow over everything.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { PerformanceMonitor } from "@react-three/drei";
import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";

export const HOLO = "#38c8ff";
export const NOW = "#ffb347";
const BACK = "#030914";
/** one clock for every hologram surface */
const TIME = { value: 0 };
const still = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

const VERT = `
varying vec3 vN; varying vec3 vV; varying vec3 vW;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vec4 m = viewMatrix * w;
  vW = w.xyz; vN = normalize(normalMatrix * normal); vV = normalize(-m.xyz);
  gl_Position = projectionMatrix * m;
}`;
const FRAG = `
uniform vec3 uColor; uniform float uPower; uniform float uFill; uniform float uScale; uniform float uTime;
varying vec3 vN; varying vec3 vV; varying vec3 vW;
void main() {
  float face = abs(dot(normalize(vN), normalize(vV)));
  float rim = pow(1.0 - face, 3.0);
  // a key light from above gives flat faces a shape of their own
  float key = 0.5 + 0.5 * dot(normalize(vN), normalize(vec3(0.35, 0.85, 0.4)));
  float y = vW.y / uScale;
  float line = 0.82 + 0.18 * sin((y * 150.0 - uTime * 1.6) * 6.2831853 * 0.5);
  float sweep = smoothstep(0.06, 0.0, abs(fract(y * 0.28 - uTime * 0.09) - 0.5)) * 0.35;
  float light = (uFill * (0.35 + 0.65 * key * key) + rim * 0.8 + sweep * uFill) * line;
  vec3 c = mix(uColor, vec3(1.0), rim * 0.35);
  gl_FragColor = vec4(c * light * uPower, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** The surface of a hologram part. power: how brightly it shines; fill: how solid its faces are; scale: units per metre-ish step of the scan lines. */
export function HoloMaterial({ color = HOLO, power = 1, fill = 0.2, scale = 2, matRef }: {
  color?: string; power?: number; fill?: number; scale?: number; matRef?: React.Ref<THREE.ShaderMaterial>;
}) {
  const uniforms = useMemo(() => ({ uColor: { value: new THREE.Color() }, uPower: { value: 1 }, uFill: { value: 0.2 }, uScale: { value: 2 }, uTime: TIME }), []);
  uniforms.uColor.value.set(color); uniforms.uPower.value = power; uniforms.uFill.value = fill; uniforms.uScale.value = scale;
  return <shaderMaterial ref={matRef} uniforms={uniforms} vertexShader={VERT} fragmentShader={FRAG} transparent blending={THREE.AdditiveBlending} depthWrite={false} side={THREE.DoubleSide} />;
}

/** Drawn first and invisibly: hides what is behind a part, so a part being shown reads as a solid thing, not a tangle of lines. */
export function Solid() {
  return <shaderMaterial vertexShader={VERT} fragmentShader="void main(){ gl_FragColor = vec4(0.0); }" colorWrite={false} side={THREE.DoubleSide} polygonOffset polygonOffsetFactor={1} polygonOffsetUnits={2} />;
}

/** The projector the hologram stands over, its beam, and the dust in it. radius and height are in the scene's own units. */
export function Projector({ radius, y, height, quiet }: { radius: number; y: number; height: number; /** only the floor: the rings would run behind fine wires */ quiet?: boolean }) {
  const spin = useRef<THREE.Group>(null);
  const dust = useRef<THREE.Points>(null);
  const reduced = useMemo(still, []);
  const ticks = useMemo(() => {
    const p: number[] = [];
    for (let i = 0; i < 120; i++) {
      const a = (i / 120) * Math.PI * 2, r1 = i % 10 === 0 ? 1.17 : 1.1;
      p.push(Math.cos(a) * 1.06, 0, Math.sin(a) * 1.06, Math.cos(a) * r1, 0, Math.sin(a) * r1);
    }
    return new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
  }, []);
  const motes = useMemo(() => {
    const p: number[] = [];
    for (let i = 0; i < 130; i++) { const a = i * 2.399, r = Math.sqrt(((i * 0.618) % 1)); p.push(Math.cos(a) * r, (i * 0.7548) % 1, Math.sin(a) * r); }
    return new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
  }, []);
  useEffect(() => () => { ticks.dispose(); motes.dispose(); }, [ticks, motes]);
  const beam = useMemo(() => ({ uColor: { value: new THREE.Color(HOLO) }, uTime: TIME }), []);
  const floor = useMemo(() => ({ uColor: { value: new THREE.Color(HOLO) } }), []);
  useFrame((_, dt) => {
    if (reduced) return;
    TIME.value += Math.min(dt, 0.1);
    if (spin.current) spin.current.rotation.y += dt * 0.12;
    if (dust.current) {
      const a = motes.getAttribute("position") as THREE.BufferAttribute;
      for (let i = 0; i < a.count; i++) a.setY(i, (a.getY(i) + dt * (0.02 + (i % 7) * 0.006)) % 1);
      a.needsUpdate = true;
    }
  });
  const flat: [number, number, number] = [-Math.PI / 2, 0, 0];
  const ring = (a: number, b: number, o: number) => (
    <mesh rotation={flat}><ringGeometry args={[a, b, 128]} /><meshBasicMaterial color={HOLO} transparent opacity={o} side={THREE.DoubleSide} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} /></mesh>
  );
  return (
    <group position={[0, y, 0]} scale={[radius, radius, radius]}>
      {quiet ? ring(0.985, 0.992, 0.35) : <>{ring(0.985, 1.0, 1)}{ring(0.7, 0.704, 0.5)}{ring(1.2, 1.204, 0.4)}{ring(0.3, 0.303, 0.4)}
      <group ref={spin}>
        <lineSegments geometry={ticks}><lineBasicMaterial color={HOLO} transparent opacity={0.6} toneMapped={false} /></lineSegments>
        {[0, 1, 2].map((i) => <mesh key={i} rotation={flat}><ringGeometry args={[0.86, 0.9, 40, 1, (i * Math.PI * 2) / 3, 1.1]} /><meshBasicMaterial color={HOLO} transparent opacity={0.55} side={THREE.DoubleSide} depthWrite={false} toneMapped={false} /></mesh>)}
      </group></>}
      {/* the floor: a grid that fades into the dark */}
      <mesh rotation={flat} position={[0, -0.01, 0]}>
        <planeGeometry args={[7, 7]} />
        <shaderMaterial uniforms={floor} transparent depthWrite={false} blending={THREE.AdditiveBlending} side={THREE.DoubleSide}
          vertexShader="varying vec2 p; void main(){ p = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }"
          fragmentShader={"uniform vec3 uColor; varying vec2 p; void main(){ vec2 q = p * 4.0; vec2 g = abs(fract(q - 0.5) - 0.5) / fwidth(q); float l = 1.0 - min(min(g.x, g.y), 1.0); float r = length(p); float fade = smoothstep(3.2, 0.4, r); gl_FragColor = vec4(uColor * (l * 0.16 * fade + 0.05 * smoothstep(1.1, 0.0, r)), 1.0);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n }"} />
      </mesh>
      {/* the beam: light thrown up from the ring, gone by the top */}
      <mesh position={[0, height / radius / 2, 0]}>
        <cylinderGeometry args={[1.18, 0.98, height / radius, 72, 1, true]} />
        <shaderMaterial uniforms={beam} transparent depthWrite={false} blending={THREE.AdditiveBlending} side={THREE.DoubleSide}
          vertexShader="varying vec2 u; void main(){ u = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }"
          fragmentShader={"uniform vec3 uColor; uniform float uTime; varying vec2 u; void main(){ float s = 0.75 + 0.25 * sin(u.x * 190.0 + uTime * 0.6) * sin(u.x * 47.0 - uTime * 0.4); gl_FragColor = vec4(uColor * pow(1.0 - u.y, 3.0) * 0.1 * s, 1.0);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n }"} />
      </mesh>
      {!quiet && <points ref={dust} geometry={motes} scale={[1, height / radius, 1]}>
        <pointsMaterial color="#9fe6ff" size={1.6} sizeAttenuation={false} transparent opacity={0.5} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </points>}
    </group>
  );
}

/** Keeps the part names readable: wherever two would overlap, the lower one moves down. */
export function Names() {
  const root = useThree((s) => s.gl.domElement.parentElement?.parentElement);
  const n = useRef(0);
  useFrame(() => {
    if (!root || n.current++ % 5) return;
    const tags = [...root.querySelectorAll<HTMLElement>(".holo-tag")].map((el) => {
      const r = el.getBoundingClientRect(), dy = Number(el.dataset.dy ?? 0);
      return { el, l: r.left, r: r.right, t: r.top - dy, h: r.height, dy };
    }).sort((a, b) => a.t - b.t);
    const set: { l: number; r: number; t: number; b: number }[] = [];
    for (const a of tags) {
      let t = a.t;
      for (let k = 0; k < tags.length; k++) {
        const hit = set.find((s) => a.l < s.r + 4 && a.r > s.l - 4 && t < s.b + 2 && t + a.h > s.t - 2);
        if (!hit) break;
        t = hit.b + 2.5;
      }
      set.push({ l: a.l, r: a.r, t, b: t + a.h });
      const dy = Math.round(t - a.t);
      if (dy !== a.dy) { a.el.dataset.dy = String(dy); a.el.style.translate = `0 ${dy}px`; }
    }
  });
  return null;
}

/** The glow. On a computer that can't keep up it switches itself off and the hologram stays smooth. */
export function Glow() {
  const [on, setOn] = useState(true);
  return (
    <>
      <PerformanceMonitor ms={400} iterations={6} bounds={() => [24, 200]} onDecline={() => setOn(false)} />
      <color attach="background" args={[BACK]} />
      <Bloom glow={on} />
    </>
  );
}

function Bloom({ glow }: { glow: boolean }) {
  const { gl, scene, camera, size } = useThree();
  const dpr = useThree((s) => s.viewport.dpr);
  const fx = useMemo(() => {
    const target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 });
    const c = new EffectComposer(gl, target);
    c.addPass(new RenderPass(scene, camera));
    const bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), 0.34, 0.5, 0.42);
    c.addPass(bloom);
    c.addPass(new OutputPass());
    return { c, target, bloom };
  }, [gl, scene, camera]);
  useEffect(() => { fx.c.setPixelRatio(dpr); fx.c.setSize(Math.max(2, size.width), Math.max(2, size.height)); }, [fx, size, dpr]);
  useEffect(() => () => { fx.c.passes.forEach((p) => p.dispose?.()); fx.c.dispose(); fx.target.dispose(); }, [fx]);
  // without the glow the picture still goes the same way, so its colours stay the same
  fx.bloom.enabled = glow;
  useFrame(() => fx.c.render(), 1);
  return null;
}
