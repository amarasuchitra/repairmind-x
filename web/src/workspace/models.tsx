import { createContext, useContext } from "react";
import * as THREE from "three";
import type { Tri } from "../sim/shell.ts";
import { HoloMaterial, HOLO } from "../hologram/look.tsx";

/** "real" shows colours and metals; "holo" draws the same shapes as light. */
export type Look = "real" | "holo";

/** How strongly a hologram piece glows: 1 is normal, less fades it back, more brings it forward. */
export const HoloLevel = createContext(1);

export function shellGeometry(tris: Tri[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(Float32Array.from(tris.flat()), 3));
  g.computeVertexNormals();
  return g;
}

/** One half of the body. Real: frosted moulded plastic that lets the light through. Holo: glowing outline. */
export function ShellHalf({ geo, look, top }: { geo: THREE.BufferGeometry; look: Look; top: boolean }) {
  const level = useContext(HoloLevel);
  if (look === "holo") {
    return (
      <group>
        <mesh geometry={geo}><HoloMaterial power={(top ? 0.42 : 0.5) * level} fill={0.07} scale={90} /></mesh>
        <lineSegments><edgesGeometry args={[geo, 25]} /><lineBasicMaterial color={HOLO} transparent opacity={Math.min(1, 0.32 * level)} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} /></lineSegments>
      </group>
    );
  }
  return (
    <mesh geometry={geo} castShadow receiveShadow>
      <meshPhysicalMaterial color={top ? "#fff6df" : "#f3ead6"} roughness={top ? 0.38 : 0.5} metalness={0} transmission={top ? 0.55 : 0.15}
        thickness={2.4} ior={1.46} clearcoat={0.5} clearcoatRoughness={0.3} sheen={0.3} sheenColor="#ffffff"
        transparent opacity={top ? 0.78 : 1} side={THREE.DoubleSide} depthWrite={!top} />
    </mesh>
  );
}
