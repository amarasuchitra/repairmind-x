/**
 * Building blocks for the part models: circuit boards with their holes, header strips, chips, sockets. Every shape is
 * a real solid from the CAD kernel, in millimetres.
 *
 * Frame, the same for every part: it lies flat, z = 0 is the underside of its board (or its base), +z is the side you
 * look at, and x, y are centred on the board. Header pins reach below z = 0.
 */

export const PITCH = 2.54;
export const PCB = 1.6;
/** standard 2.54 mm header: plastic body, and how far its pins stand out below it */
export const BODY = 2.54;
export const TIP = 6;

export function builder(r) {
  const solids = [];
  const pins = {};
  const add = (mat, shape) => { solids.push({ mat, shape }); return shape; };
  const flat = (drawing, z, h) => drawing.sketchOnPlane("XY", z).extrude(h);

  /** a block standing on z, centred on x, y */
  const block = ([w, d, h], [x, y, z], { round = 0, turn = 0 } = {}) => {
    let s = flat(r.drawRoundedRectangle(w, d, Math.min(round, w / 2 - 0.01, d / 2 - 0.01)), z, h);
    if (turn) s = s.rotate(turn, [0, 0, 0], [0, 0, 1]);
    return s.translate(x, y, 0);
  };
  const rod = (radius, h, at, axis = [0, 0, 1]) => r.makeCylinder(radius, h, at, axis);
  const tube = (ro, ri, h, [x, y, z]) => flat(r.drawCircle(ro).cut(r.drawCircle(ri)), z, h).translate(x, y, 0);
  /** a turned shape: [radius, height] pairs spun round z */
  const turned = (pts, [x, y, z]) => {
    let p = r.draw(pts[0]);
    for (const q of pts.slice(1)) p = p.lineTo(q);
    return p.close().sketchOnPlane("XZ").revolve([0, 0, 1]).translate(x, y, z);
  };

  const holes = [];
  return {
    r, solids, pins, holes, add, flat, block, rod, tube, turned,
    box: (mat, size, at, o) => add(mat, block(size, at, o)),
    cyl: (mat, radius, h, at, axis) => add(mat, rod(radius, h, at, axis)),

    /** the circuit board: holes are [x, y, diameter]; "mount" ones are for screws */
    board({ w, h, t = PCB, round = 0.8, mat = "pcbBlue", mount = [], drill = [], shape }) {
      let d = shape ?? r.drawRoundedRectangle(w, h, round);
      for (const [x, y, dia] of [...mount, ...drill]) d = d.cut(r.drawCircle(dia / 2).translate(x, y));
      for (const [x, y, dia] of mount) holes.push([x, y, dia]);
      return add(mat, flat(d, 0, t));
    },

    /**
     * A row of header pins soldered in the board, long ends down. names go along +x (or +y). Each pin's connection
     * point is its lower tip, where a jumper wire pushes on.
     */
    header(names, [x, y], { along = "x", z = 0, bar = true } = {}) {
      const n = names.length;
      const at = (i) => { const o = (i - (n - 1) / 2) * PITCH; return along === "x" ? [x + o, y] : [x, y + o]; };
      if (bar) add("plastic", block(along === "x" ? [n * PITCH, 2.5, BODY] : [2.5, n * PITCH, BODY], [x, y, z - BODY]));
      names.forEach((name, i) => {
        const [px, py] = at(i);
        add("gold", block([0.64, 0.64, BODY + TIP + PCB + 1.4], [px, py, z - BODY - TIP]));
        add("gold", tube(0.95, 0.5, 0.05, [px, py, z + PCB]));
        if (name) this.pin(name, [px, py, z - BODY - TIP], [0, 0, -1], "pin", [px, py, z + PCB + 1.4]);
      });
    },
    /** the same strip bent to leave over the board's edge (ultrasonic, sound sensor, relay) */
    sideHeader(names, [x, y], dir) {
      const n = names.length;
      const alongX = dir[0] === 0;
      names.forEach((name, i) => {
        const o = (i - (n - 1) / 2) * PITCH;
        const p = alongX ? [x + o, y] : [x, y + o];
        const len = 9;
        const mid = [p[0] + dir[0] * (len / 2 + 0.4), p[1] + dir[1] * (len / 2 + 0.4)];
        add("gold", block([0.64, 0.64, 2.6], [p[0], p[1], -0.6]));
        add("gold", block(alongX ? [0.64, len + 1.4, 0.64] : [len + 1.4, 0.64, 0.64], [mid[0], mid[1], PCB + 0.4]));
        add("gold", tube(0.95, 0.5, 0.05, [p[0], p[1], PCB]));
        const tip = [p[0] + dir[0] * (len + 1.1), p[1] + dir[1] * (len + 1.1), PCB + 0.72];
        this.pin(name, tip, [dir[0], dir[1], 0], "pin", [p[0], p[1], PCB]);
      });
      const c = [x + dir[0] * 2.2, y + dir[1] * 2.2, PCB];
      add("plastic", block(alongX ? [n * PITCH, 2.5, 2.5] : [2.5, n * PITCH, 2.5], c));
    },

    /** a bare pad for soldering a wire to */
    pad(name, [x, y], { size = 2.4, z = PCB, square = false } = {}) {
      add("gold", square ? block([size, size, 0.06], [x, y, z]) : rod(size / 2, 0.06, [x, y, z]));
      this.pin(name, [x, y, z + 0.06], [0, 0, 1], "solder", [x, y, z + 0.06]);
    },

    /** where a wire joins: at = the exact point, dir = the way the wire leaves, label = where the name is printed */
    pin(name, at, dir, join, label = at) { pins[name] = { at, dir, join, label }; },

    /** a moulded chip with its legs */
    chip([w, d, h], [x, y], { legs = 0, sides = 2, turn = 0, z = PCB } = {}) {
      add("chip", block([w, d, h], [x, y, z + 0.1], { round: 0.15, turn }));
      if (!legs) return;
      const c = Math.cos((turn * Math.PI) / 180), s = Math.sin((turn * Math.PI) / 180);
      const put = (lx, ly, a, b) => add("steel", block([a, b, 0.25], [x + lx * c - ly * s, y + lx * s + ly * c, z], { turn }));
      const span = (len) => (i) => (i - (legs - 1) / 2) * Math.min(1.27, (len * 0.86) / legs);
      for (let i = 0; i < legs; i++) for (const k of [-1, 1]) {
        put(span(w)(i), k * (d / 2 + 0.45), 0.3, 0.95);
        if (sides === 4) put(k * (w / 2 + 0.45), span(d)(i), 0.95, 0.3);
      }
    },
    /** a small surface-mount resistor or capacitor */
    smd([x, y], { turn = 0, mat = "chip", size = [1.6, 0.8, 0.5], z = PCB } = {}) {
      add(mat, block([size[0] * 0.62, size[1], size[2]], [x, y, z], { turn }));
      const c = Math.cos((turn * Math.PI) / 180), s = Math.sin((turn * Math.PI) / 180);
      for (const k of [-1, 1]) add("steel", block([size[0] * 0.2, size[1] * 1.02, size[2] * 1.05], [x + k * size[0] * 0.41 * c, y + k * size[0] * 0.41 * s, z], { turn }));
    },
    /** a USB socket whose mouth looks along dir (±x) */
    usb([w, l, h], [x, y], side, { z = PCB } = {}) {
      const outer = block([l, w, h], [x, y, z], { round: 0.3 });
      const cavity = block([l, w - 1, h - 1], [x + side * 1, y, z + 0.5], { round: 0.2 });
      add("steel", outer.cut(cavity));
      add("plastic", block([l * 0.6, w * 0.6, h * 0.24], [x - side * l * 0.08, y, z + h * 0.38]));
    },
    /** a can capacitor standing up */
    can(radius, h, [x, y], { z = PCB, mat = "sleeve" } = {}) {
      add(mat, block([radius * 2, radius * 2, h - 0.4], [x, y, z], { round: radius - 0.02 }));
      add("steel", rod(radius * 0.86, 0.4, [x, y, z + h - 0.4]));
    },
  };
}
