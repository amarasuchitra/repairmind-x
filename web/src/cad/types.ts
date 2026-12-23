export type Vec = [number, number, number];

/** How a wire joins: pin = a header pin a jumper pushes onto, solder = a pad or tab, lead = a loose wire, leg = a bare metal leg, plug = a servo plug. */
export type Join = "pin" | "solder" | "lead" | "leg" | "plug";

export interface CadPin {
  /** the exact point the wire meets, in mm in the part's own frame */
  at: Vec;
  /** the way the wire leaves */
  dir: Vec;
  join: Join;
  /** where the pin can be pointed at from above */
  label: Vec;
}

export interface CadGroup { mat: string; /** vertices */ v: number; /** indices */ i: number; /** edge points */ e: number; /** byte offset */ at: number }

export interface CadPart {
  min: Vec;
  max: Vec;
  /** the part itself, when leads or a plug make the whole thing longer */
  body?: Vec;
  pins: Record<string, CadPin>;
  /** screw holes: x, y, diameter */
  holes: Vec[];
  groups: CadGroup[];
  solids: number;
  volume: number;
  /** drawing: size and pins from a published drawing; listed: published size; typical: versions differ */
  sure: "drawing" | "listed" | "typical";
  src: string[][];
  varies?: string;
  port?: { side: number[]; y: number; z: number; w: number; h: number; x?: number };
  spin?: { mat: string; at: Vec };
  mark?: Record<string, Vec>;
}
