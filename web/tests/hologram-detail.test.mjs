import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { detail, lookOf, LOOKS } from "../src/hologram/detail.ts";
import { generalModel } from "../src/hologram/devices.ts";

const DEVICES = ["record player", "desk fan", "laptop", "phone", "circuit board", "washing machine", "toaster"];
const part = (over) => ({ name: "x", label: "x", shape: "box", size: [1, 0.2, 0.6], position: [0, 0, 0], rotation: [0, 0, 0], out: [0, 1, 0], aliases: [], ...over });
const extent = (g) => { g.computeBoundingBox(); const b = g.boundingBox; return ["x", "y", "z"].map((k) => b.max[k] - b.min[k]); };

test("every part of every general device can be drawn, at about its own size", () => {
  for (const d of DEVICES) for (const p of generalModel(d).parts) {
    const g = detail({ ...p, copies: undefined });
    assert.ok(g.getAttribute("position").array.every(Number.isFinite), `${d}: ${p.name}`);
    const long = Math.max(...p.size), got = Math.max(...extent(g));
    const cord = ["plug", "battery", "arm"].includes(lookOf(p));
    assert.ok(got > long * 0.8 && got < long * (cord ? 2.6 : 1.5), `${d}: ${p.name} is ${got}, asked for ${long}`);
  }
});

test("every look can be drawn on every shape", () => {
  for (const look of LOOKS) for (const over of [{}, { size: [0.1, 1, 0.6], out: [1, 0, 0] }, { size: [1, 0.6, 0.1], out: [0, 0, -1] }, { shape: "cylinder", size: [0.5, 0.5, 0.2] }, { shape: "torus", size: [0.8, 0.05] }, { shape: "sphere", size: [0.5] }]) {
    const g = detail(part({ look, ...over }));
    assert.ok(g.getAttribute("position").count > 0 && g.getAttribute("position").array.every(Number.isFinite), `${look} ${JSON.stringify(over)}`);
  }
});

test("a part's name says what it looks like, and an unknown look is ignored", () => {
  const look = (name, over) => lookOf(part({ name, label: name, ...over }));
  assert.equal(look("keyboard"), "keyboard");
  assert.equal(look("motherboard"), "pcb");
  assert.equal(look("front_guard", { shape: "cylinder" }), "cage");
  assert.equal(look("blade_cap", { shape: "cylinder" }), "knob");
  assert.equal(look("thing", { look: "dragon" }), "panel");
  assert.equal(look("thing", { look: "gear" }), "gear");
});

test("the server offers exactly the looks the page can draw", () => {
  const py = readFileSync(new URL("../../agent/repairmind/hologram/model.py", import.meta.url), "utf8");
  const listed = [...py.match(/Look = Literal\[([^\]]*)\]/)[1].matchAll(/"(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual([...listed].sort(), [...LOOKS].sort());
});
