import { useEffect, useState } from "react";
import * as THREE from "three";
import type { ManifoldToplevel } from "manifold-3d";
import wasmUrl from "manifold-3d/manifold.wasm?url";
import { stl, type ShellSpec, type Tri } from "../sim/shell.ts";
import { buildCase } from "./case.ts";
import { layout as layoutFor, type Layout } from "./layout.ts";
import type { Project } from "../build/project.ts";

export interface CaseMesh { front: THREE.BufferGeometry; back: THREE.BufferGeometry; /** plastic in the two halves, mm³ */ volume: [number, number] }

let kernel: Promise<ManifoldToplevel> | null = null;
const load = () => (kernel ??= import("manifold-3d").then(async (m) => { const k = await m.default({ locateFile: () => wasmUrl }); k.setup(); return k; }));

async function make(spec: ShellSpec, layout: Layout): Promise<CaseMesh> {
  const k = await load();
  const c = buildCase(k, spec, layout);
  const geo = (m: typeof c.front) => {
    const { vertProperties, triVerts } = m.getMesh();
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(vertProperties), 3));
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(triVerts), 1));
    const flat = g.toNonIndexed();
    flat.computeVertexNormals();
    g.dispose();
    return flat;
  };
  const out: CaseMesh = { front: geo(c.front), back: geo(c.back), volume: [c.front.volume(), c.back.volume()] };
  c.free();
  return out;
}

/** Both halves as printable files, or null when this browser can't run the kernel. */
export async function caseStl(project: Project, spec: ShellSpec): Promise<{ front: ArrayBuffer; back: ArrayBuffer } | null> {
  try {
    const c = await make(spec, layoutFor(project, spec));
    return { front: meshStl(c.front, "front"), back: meshStl(c.back, "back") };
  } catch (e) { console.warn("case model", e); return null; }
}

/** The case for this layout, once it has been worked out; null until then, or if this browser can't run the kernel. */
export function useCase(spec: ShellSpec, layout: Layout | null): CaseMesh | null {
  const [mesh, setMesh] = useState<CaseMesh | null>(null);
  useEffect(() => {
    if (!layout) { setMesh(null); return; }
    let live = true;
    // a slider being dragged only builds the case it stops on
    const wait = setTimeout(async () => {
      try {
        const m = await make(spec, layout);
        if (live) setMesh(m); else { m.front.dispose(); m.back.dispose(); }
      } catch (e) { console.warn("case model", e); if (live) setMesh(null); }
    }, 180);
    return () => { live = false; clearTimeout(wait); };
  }, [spec, layout]);
  useEffect(() => () => { mesh?.front.dispose(); mesh?.back.dispose(); }, [mesh]);
  return mesh;
}

/** A half as binary STL, ready for the slicer. */
export function meshStl(geo: THREE.BufferGeometry, name: string): ArrayBuffer {
  const p = geo.getAttribute("position").array;
  const tris: Tri[] = [];
  for (let i = 0; i < p.length; i += 9) tris.push(Array.from(p.slice(i, i + 9)) as Tri);
  return stl(tris, name);
}
