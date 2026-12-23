/** Which real pin each end of a wire goes to: the checker's names on one side, the CAD models' named pins on the other. */
import type { Conn } from "../build/engine.ts";
import type { Project } from "../build/project.ts";
import { CAD } from "./parts.gen.ts";
import type { CadPin } from "./types.ts";

/** Names the checker uses where the part itself is printed differently. */
const ALIAS: Record<string, Record<string, string>> = {
  esp32: { "VIN (5V)": "VIN" },
  ring: { VCC: "5V" },
  strip: { VCC: "5V" },
  light: { AO: "leg 1" },
  lipo: { "charger board OUT+": "OUT+", "charger board OUT−": "OUT−" },
};

export const pinName = (part: string, name: string): string => ALIAS[part]?.[name] ?? name;

export interface End { uid: string; part: string; pin: string; cad: CadPin }

/** Both ends of a wire, or null when the part isn't there. */
export function ends(c: Conn, project: Project): { a: End; b: End } | null {
  const one = (uid: string | undefined, name: string): End | null => {
    const id = project.parts.find((p) => p.uid === uid)?.id;
    if (!uid || !id || !CAD[id]) return null;
    const pin = pinName(id, name);
    const cad = CAD[id].pins[pin];
    return cad ? { uid, part: id, pin, cad } : null;
  };
  const a = one(c.a, c.fromPin), b = one(c.b, c.toPin);
  return a && b ? { a, b } : null;
}
