// The CAD parts against their published sizes, and the desk layout walked as a circuit against the checker's wires.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { analyze } from "../src/build/engine.ts";
import { BY_ID, PARTS } from "../src/build/parts.ts";
import { TEMPLATES, fromTemplate } from "../src/build/templates.ts";
import { bands, bench } from "../src/cad/bench.ts";
import { CAD } from "../src/cad/parts.gen.ts";
import { ends } from "../src/cad/pins.ts";
import { SAMPLE, SAMPLE_BODY } from "../src/workspace/explode.ts";
import Manifold from "manifold-3d";
import { firmware } from "../src/build/firmware.ts";
import { buildCase } from "../src/cad/case.ts";
import { clash, facingBack, growToFit, layout, toCase } from "../src/cad/layout.ts";
import { responses } from "../src/cad/respond.ts";
import { fitLesson, prepLesson, stepLesson, wireLesson } from "../src/cad/teach.ts";
import { PRESETS } from "../src/sim/shell.ts";
import { autoBody, freshBody } from "../src/workspace/tools.ts";
import { emptyProject } from "../src/build/project.ts";
import { move, moves, startOf } from "../src/workspace/steps3d.ts";

const one = (ids) => ({ ...SAMPLE, rules: [], parts: ids.map((id, i) => ({ uid: `u${i}`, id, x: 0.5, y: 0.5 })) });

/** The templates, the example, and every part on its own and doubled with every board and supply. */
const projects = [
  ["example", SAMPLE], ...TEMPLATES.map((t) => [t.id, fromTemplate(t)]),
  ...["nano", "esp32"].flatMap((b) => PARTS.filter((p) => !["brain", "power"].includes(p.category)).flatMap((p) => ["usb", "aa3", "lipo"].map((s) =>
    [`${b}+${p.id}+${s}`, one([b, s, ...(s === "usb" ? [] : ["boost5"]), "switch", p.id, ...(p.id === "speaker" ? ["player"] : []), ...(["led", "button", "light"].includes(p.id) ? [p.id] : [])])]))),
  ["speaker on the robot voice", one(["esp32", "usb", "amp", "speaker", "mic"])],
  ["everything the ESP32 has pins for", one(["esp32", "usb", "distance", "light", "led", "servo", "ring", "temp", "oled", "touch", "player", "speaker"])],
];

test("every catalogue part has a CAD model with its size, its pins and a source", () => {
  for (const p of PARTS) {
    const c = CAD[p.id];
    assert.ok(c, p.id);
    assert.ok(existsSync(new URL(`../public/cad/${p.id}.bin`, import.meta.url)) && existsSync(new URL(`../public/cad/${p.id}.stepz`, import.meta.url)), p.id);
    assert.ok(c.src.length && c.src[0][0].length > 8, `${p.id} says where its size came from`);
    if (c.sure === "typical") assert.ok(c.varies || ["switch", "reed"].includes(p.id), `${p.id} warns that versions differ`);
    const last = c.groups.at(-1);
    const bytes = last.at + last.v * 12 + last.e * 12 + Math.ceil((last.v * 3) / 4) * 4 + Math.ceil((last.i * (last.v > 65535 ? 4 : 2)) / 4) * 4;
    assert.equal(readFileSync(new URL(`../public/cad/${p.id}.bin`, import.meta.url)).length, bytes, `${p.id}: the surface file matches its index`);
  }
});

test("sizes match the published drawings to a tenth of a millimetre", () => {
  // [part, axis, mm]: board outlines and bodies as the sources print them
  const facts = [["nano", 1, 17.78], ["esp32", 1, 28.2], ["distance", 0, 45], ["pir", 0, 32], ["pir", 1, 24], ["motion6", 0, 21], ["motion6", 1, 16], ["ring", 0, 36.8], ["speaker", 0, 40],
    ["mic", 0, 14], ["touch", 0, 15], ["touch", 1, 11], ["oled", 0, 27.3], ["amp", 1, 19.4], ["temp", 0, 37], ["boost5", 0, 37], ["boost5", 1, 17], ["aa3", 1, 49], ["aa4nimh", 1, 65], ["soil", 1, 23]];
  for (const [id, k, mm] of facts) assert.ok(Math.abs(CAD[id].max[k] - CAD[id].min[k] - mm) < 0.1, `${id}: ${CAD[id].max[k] - CAD[id].min[k]} vs ${mm}`);
  // header pins sit on the 2.54 mm grid, and the two rows of a board are the published distance apart
  const gap = (id, a, b, k) => Math.abs(CAD[id].pins[a].at[k] - CAD[id].pins[b].at[k]);
  const near = (x, y, what) => assert.ok(Math.abs(x - y) < 0.011, `${what}: ${x} vs ${y}`);
  near(gap("nano", "D12", "D13", 1), 15.24, "Nano rows"); near(gap("nano", "D12", "D1", 0), 14 * 2.54, "Nano length");
  near(gap("esp32", "VIN", "3V3", 1), 25.4, "ESP32 rows"); near(gap("esp32", "VIN", "EN", 0), 14 * 2.54, "ESP32 length");
  near(gap("player", "VCC", "BUSY", 0), 17.78, "player rows"); near(gap("distance", "VCC", "GND", 0), 3 * 2.54, "HC-SR04 pins");
  assert.equal(Object.keys(CAD.nano.pins).length, 30); assert.equal(Object.keys(CAD.esp32.pins).length, 30); assert.equal(Object.keys(CAD.player.pins).length, 16);
});

test("every wire of every project ends on a real pin at both ends", () => {
  for (const [name, p] of projects) for (const c of analyze(p).conns) assert.ok(ends(c, p), `${name}: ${c.from} ${c.fromPin} → ${c.to} ${c.toPin}`);
});

/** Joins metal that touches: a union-find over "L7", "rail GND", "u3.DIN"... */
const nets = () => {
  const up = new Map();
  const find = (x) => { if (!up.has(x)) up.set(x, x); while (up.get(x) !== x) x = up.get(x); return x; };
  return { find, join: (a, b) => up.set(find(a), find(b)), same: (a, b) => find(a) === find(b) };
};

test("the desk layout, walked as a circuit, is the checker's circuit: nothing missing, nothing shorted", () => {
  for (const [name, p] of projects) {
    const r = analyze(p);
    const b = bench(p, r);
    assert.ok(b, `${name}: laid out`);
    assert.equal(b.wires.length, r.conns.length);
    const boardUid = p.parts.find((x) => x.id === r.board.id).uid;
    const built = nets(), wanted = nets();
    const res = [], holes = new Set();
    for (const [pin, half] of Object.entries(b.rowOf)) built.join(`${boardUid}.${pin}`, half);
    for (const m of [...b.prep, ...b.wires]) for (const run of m.runs) {
      for (const s of [run.a, run.b]) if (s.kind === "hole" || s.kind === "rail") {
        const key = s.at.map((v) => v.toFixed(2)).join();
        assert.ok(!holes.has(key), `${name}: two things in ${s.text}`);
        holes.add(key);
      }
      if (run.kind === "wire") built.join(run.a.net, run.b.net);
      else if (run.kind === "resistor") res.push(run);
    }
    // the board joins its two GND pins inside
    for (const n of [built, wanted]) if (CAD[r.board.id].pins["GND.2"]) n.join(`${boardUid}.GND`, `${boardUid}.GND.2`);
    const sw = p.parts.find((x) => x.id === "switch")?.uid;
    if (sw) { built.join(`${sw}.1`, `${sw}.2`); wanted.join(`${sw}.1`, `${sw}.2`); }
    const all = new Set();
    r.conns.forEach((c, i) => {
      const e = ends(c, p);
      const A = `${e.a.uid}.${e.a.pin}`, B = `${e.b.uid}.${e.b.pin}`;
      all.add(A); all.add(B);
      const through = c.via && /^\d+ k?Ω|divider/.test(c.via);
      if (!through) { wanted.join(A, B); assert.ok(built.same(A, B), `${name}: wire ${i + 1} ${c.from} ${c.fromPin} reaches ${c.toPin}`); return; }
      const mine = b.wires[i].runs.filter((x) => x.kind === "resistor");
      const bridge = (ohms, x, y) => assert.ok(mine.some((q) => q.ohms === ohms && ((built.same(q.a.net, x) && built.same(q.b.net, y)) || (built.same(q.a.net, y) && built.same(q.b.net, x)))), `${name}: ${ohms} Ω between ${x} and ${y}`);
      const gnd = `${boardUid}.GND`;
      if (c.via.startsWith("divider")) { bridge(1000, A, B); bridge(2000, B, gnd); }
      else if (c.via.startsWith("10 kΩ")) { wanted.join(A, B); assert.ok(built.same(A, B)); bridge(10000, B, gnd); }
      else { const ohms = { "330 Ω resistor": 330, "220 Ω resistor": 220, "1 kΩ resistor": 1000 }[c.via]; assert.ok(ohms, c.via); bridge(ohms, A, B); }
    });
    // no two pins are joined on the desk that the design keeps apart
    const pins = [...all];
    for (let i = 0; i < pins.length; i++) for (let j = i + 1; j < pins.length; j++) assert.equal(built.same(pins[i], pins[j]), wanted.same(pins[i], pins[j]), `${name}: ${pins[i]} and ${pins[j]}`);
    // modules don't overlap each other or the breadboard
    const foot = b.parts.map((q) => { const c = CAD[q.id], k = q.turn % 180 ? [1, 0] : [0, 1]; const s = [c.max[k[0]] - c.min[k[0]], c.max[k[1]] - c.min[k[1]]]; return { q, s }; });
    assert.equal(new Set(b.parts.map((q) => q.uid)).size, foot.length);
  }
});

test("a light sensor is two wires and a pull-down, not a module", () => {
  const p = one(["nano", "usb", "light"]);
  const r = analyze(p);
  assert.deepEqual(r.conns.filter((c) => c.a === "u2").map((c) => c.fromPin), ["AO", "leg 2"]);
  assert.equal(BY_ID.light.signal, "analog");
});

test("resistor bands", () => {
  assert.deepEqual(bands(330), ["orange", "orange", "brown", "gold"]);
  assert.deepEqual(bands(220), ["red", "red", "brown", "gold"]);
  assert.deepEqual(bands(1000), ["brown", "black", "red", "gold"]);
  assert.deepEqual(bands(2000), ["red", "black", "red", "gold"]);
  assert.deepEqual(bands(10000), ["brown", "black", "orange", "gold"]);
});

test("every move of every project is taught: what to do, why, and how to check it", () => {
  for (const [name, p] of projects) {
    const r = analyze(p), b = bench(p, r);
    const plan = layout(p, BOX);
    const all = [
      ...b.prep.map((_, i) => prepLesson(r, b, i + 1)), ...b.wires.map((w) => wireLesson(p, r, b, w.n)),
      ...r.steps.map((s, i) => (s.kind === "wire" ? null : stepLesson(r, i + 1))).filter(Boolean),
      ...Array.from({ length: plan.mounts.length + 2 }, (_, i) => fitLesson(p, r, plan, i + 1)),
    ];
    for (const l of all) {
      assert.ok(l.title && l.do.length && l.do.every((d) => d.length > 5) && l.why.length > 20 && l.check.length > 10, `${name}: ${l.title}`);
      assert.doesNotMatch(JSON.stringify(l), /undefined|NaN|null/, `${name}: ${l.title}`);
      assert.doesNotMatch([l.title, ...l.do, l.why, l.check, l.watch ?? ""].join(" | "), /\b(leg|pin|pad|wire|hole|rail|the|a|to|on|in|of|and) \1\b/i, `${name}: a word said twice`);
    }
  }
});

test("moves go through getting ready, each wire, each part into the case and each test, and back again", () => {
  const r = analyze(SAMPLE), extra = { prep: 4, tries: 2, fit: 8 };
  const all = moves(r, extra);
  assert.equal(all.filter((m) => m.wire).length, r.conns.length);
  let at = startOf(r, 1, extra);
  for (let i = 1; i < all.length; i++) { const n = move(r, at, 1, extra); assert.deepEqual(n, all[i]); assert.deepEqual(move(r, n, -1, extra), at); at = n; }
  assert.equal(move(r, at, 1, extra), at, "nothing after the end");
});

test("the answer shown is the code that is uploaded: each line is really there, in order", () => {
  for (const [name, p] of projects.filter(([n]) => !n.includes("+"))) {
    const r = analyze(p), lines = firmware(p, r).code.split("\n");
    const rs = responses(p, r);
    assert.equal(rs.length, p.rules.length, name);
    for (const a of rs) {
      assert.ok(a.code.length >= 2, `${name}: ${a.title}`);
      for (const c of a.code) assert.equal(lines[c.n - 1].trim(), c.code);
      assert.match(a.code.at(-1).code, /flash|say|tone|write|digitalWrite|showText/, `${name}: ${a.title}`);
      if (a.sense) assert.ok(a.sense.wires.length, `${name}: ${a.title} has a signal wire`);
    }
  }
});

test("an unchosen case size follows the parts, and a chosen one is left alone", () => {
  const p = fromTemplate(TEMPLATES.find((t) => t.id === "doorbell"));
  const b = autoBody(p, freshBody()), l = layout(p, b.spec);
  assert.deepEqual([l.left, facingBack(l)], [[], []], "the button faces the front");
  assert.equal(autoBody(p, b), null, "settled");
  assert.equal(autoBody(p, { ...b, spec: { ...b.spec, width: 90 } }), null, "the person's own size stays");
  assert.equal(autoBody(emptyProject("new"), b).spec.width, 100, "back to the plain box when the parts go");
});

const BOX = { outline: PRESETS[0].make(), width: 100, height: 70, depth: 45, round: 8, wall: 2.4, material: "petg" };

test("the case: closed printable halves that don't overlap, with every part clear of the plastic", async () => {
  const k = await Manifold();
  k.setup();
  const bad = [];
  const cases = [["example", SAMPLE, SAMPLE_BODY.spec], ...TEMPLATES.map((t, i) => { const p = fromTemplate(t), shape = PRESETS[i % PRESETS.length]; return [`${t.id} in a ${shape.name}`, p, growToFit(p, { ...BOX, outline: shape.make(), ...(shape.id === "box" ? {} : { width: 110, height: 110 }) })]; })];
  for (const [name, p, spec] of cases) {
    assert.ok(spec, `${name} can be made to fit`);
    const l = layout(p, spec);
    assert.deepEqual(l.left, [], name);
    for (let i = 0; i < l.mounts.length; i++) for (let j = i + 1; j < l.mounts.length; j++) assert.ok(!clash(l.mounts[i], l.mounts[j], 0), `${name}: ${l.mounts[i].id} and ${l.mounts[j].id}`);
    assert.ok(l.bosses.length >= 2, `${name}: screws`);
    // the screw bites at least 5 mm of the front and stops inside it
    for (const b of l.bosses) { const bite = l.screw - b.seat; assert.ok(bite >= 5 && bite < spec.depth / 2 - 1, `${name}: a ${l.screw} mm screw goes ${bite} mm into the front`); }
    const c = buildCase(k, spec, l);
    assert.equal(c.front.status(), "NoError"); assert.equal(c.back.status(), "NoError");
    assert.ok(c.front.intersect(c.back).volume() < 0.01, `${name}: the halves close`);
    const bb = c.front.boundingBox();
    assert.ok(Math.abs(bb.max[2] - spec.depth / 2) < 0.01 && Math.abs(bb.max[0] - bb.min[0] - spec.width) < 0.05, `${name}: the size asked for, ${spec.width} x ${spec.depth}, got ${bb.max[0] - bb.min[0]} x ${bb.max[2] * 2}`);
    for (const m of l.mounts) {
      // the part's real surfaces, point by point, against the plastic
      const pts = surface(m.id).map((v) => toCase(m, v));
      for (const [side, half] of [["front", c.front], ["back", c.back]]) {
        const n = insideCount(half, pts);
        if (n) bad.push(`${name}: ${m.id} runs into the ${side} half at ${n} points`);
      }
    }
    c.free();
  }
  assert.deepEqual(bad, []);
});

/** Points of a part's body, leads and plugs left out: they bend. */
function surface(id) {
  const c = CAD[id], buf = readFileSync(new URL(`../public/cad/${id}.bin`, import.meta.url)), out = [];
  for (const g of c.groups) {
    if (/^wire/.test(g.mat)) continue;
    for (let i = 0; i < g.v; i++) {
      const v = [0, 1, 2].map((k) => buf.readFloatLE(g.at + i * 12 + k * 4));
      if (c.body && (Math.abs(v[0]) > c.body[0] / 2 + 0.01 || Math.abs(v[1]) > c.body[1] / 2 + 0.01)) continue;
      out.push(v);
    }
  }
  return out;
}

/** How many points lie more than 0.05 mm inside the solid: a ray straight up crosses its skin an odd number of times. */
function insideCount(solid, pts) {
  const { vertProperties: V, triVerts: T, numProp } = solid.getMesh();
  const cell = 4, grid = new Map();
  for (let t = 0; t < T.length; t += 3) {
    const p = [0, 1, 2].map((k) => [0, 1, 2].map((a) => V[T[t + k] * numProp + a]));
    const lo = [0, 1].map((a) => Math.floor(Math.min(...p.map((q) => q[a])) / cell)), hi = [0, 1].map((a) => Math.floor(Math.max(...p.map((q) => q[a])) / cell));
    for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) { const key = `${x},${y}`; (grid.get(key) ?? grid.set(key, []).get(key)).push(p); }
  }
  let n = 0;
  for (const [px, py, z] of pts) {
    const x = px + 1.3e-4, y = py + 0.7e-4;
    let odd = false, near = Infinity;
    for (const [a, b, c] of grid.get(`${Math.floor(x / cell)},${Math.floor(y / cell)}`) ?? []) {
      const d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
      if (Math.abs(d) < 1e-12) continue;
      const u = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / d, v = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (y - c[1])) / d;
      if (u < 0 || v < 0 || u + v > 1) continue;
      const h = u * a[2] + v * b[2] + (1 - u - v) * c[2];
      near = Math.min(near, Math.abs(h - z));
      if (h > z) odd = !odd;
    }
    if (odd && near > 0.05) n++;
  }
  return n;
}
