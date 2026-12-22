// The 3D steps: what each repair sentence moves, and which pieces and wire each build step shows.
import assert from "node:assert/strict";
import { test } from "node:test";
import { analyze } from "../src/build/engine.ts";
import { EXAMPLE, generalModel } from "../src/hologram/devices.ts";
import { cleanModel, readStep, stepScene, travel } from "../src/hologram/scene.ts";
import { SAMPLE, SAMPLE_BODY, explode } from "../src/workspace/explode.ts";
import { buildStage, move } from "../src/workspace/steps3d.ts";

const acts = (device, text) => Object.fromEntries(readStep(text, generalModel(device).parts).acts.map((a) => [a.name, a.act]));

test("each repair sentence moves the parts it names, the way it says", () => {
  const tt = "Example belt-drive turntable (EX-TT20)";
  assert.deepEqual(acts(tt, "Switch the turntable off and unplug it from the wall."), { power_plug: "off" });
  assert.deepEqual(acts(tt, "Take the mat off, then lift the platter straight up and set it down face first on a towel."), { mat: "off", platter: "off" });
  assert.deepEqual(acts(tt, "Refit the platter, then put the mat back."), { platter: "on", mat: "on" });
  const loop = readStep(EXAMPLE.steps[3].text, generalModel(tt).parts);
  assert.deepEqual(loop.acts, [{ name: "belt", act: "on" }]);
  assert.deepEqual(loop.near, ["sub_platter", "motor_pulley"]);
  assert.deepEqual(acts("Dell laptop", "Unscrew the screws and pry off the bottom cover."), { screws: "off", bottom_cover: "off" });
  assert.deepEqual(acts("Dell laptop", "Clean the fan with a soft brush"), { fan: "clean" });
  assert.deepEqual(acts("desk fan", "Turn the blade cap clockwise to loosen it."), { blade_cap: "turn" });
  // a warning is never acted out
  assert.deepEqual(acts("Dell laptop", "Don't remove the battery."), {});
  assert.deepEqual(acts("Dell laptop", "Lift the keyboard without pulling the motherboard."), { keyboard: "off" });
  assert.deepEqual(acts("Dell laptop", "From the bottom cover, remove the screws."), { screws: "off" });
  assert.deepEqual(acts("Dell laptop", "Wait ten minutes."), {});
});

test("parts taken off stay off until they go back", () => {
  const parts = generalModel("record player").parts;
  assert.deepEqual(stepScene(EXAMPLE.steps, 3, parts).gone.sort(), ["mat", "platter", "power_plug"]);
  const last = stepScene(EXAMPLE.steps, 5, parts);
  assert.deepEqual(last.gone, ["power_plug"]);
  assert.deepEqual(last.acts.map((a) => a.act), ["on", "on"]);
  assert.equal(travel("off", false, 1), 1);
  assert.equal(travel("on", true, 1), 0);
  assert.equal(travel(null, true, 0), 1);
});

test("every device gets a shape, and the right one", () => {
  const family = (d) => generalModel(d).family;
  assert.equal(family("Bosch washing machine"), "washing machine");
  assert.equal(family("iPhone 13"), "phone");
  assert.equal(family("Sony headphones"), "");
  assert.equal(family("Usha ceiling fan"), "fan");
  assert.equal(family("HP laptop with a noisy fan"), "laptop");
  assert.ok(generalModel("something odd").parts.length > 5);
  for (const d of ["laptop", "turntable", "washer", "phone", "pcb", "fan", "x"]) {
    const { parts } = generalModel(d);
    assert.equal(new Set(parts.map((p) => p.name)).size, parts.length);
    assert.ok(cleanModel({ parts }), d);
  }
  assert.equal(cleanModel({ parts: [{ name: "a", shape: "box", size: [1, 1, 1] }] }), null);
});

test("build steps: the wiring step shows every wire, one at a time, between two real parts", () => {
  const report = analyze(SAMPLE);
  const { pieces } = explode(SAMPLE, SAMPLE_BODY.spec, "Star");
  let at = { step: 1, wire: 0 };
  let wires = 0;
  const kinds = new Set();
  for (let i = 0; i < 200; i++) {
    const s = buildStage(report, pieces, at);
    kinds.add(s.kind);
    assert.ok(s.active.length > 0, `step ${at.step} shows something`);
    if (s.kind === "wire") {
      wires++;
      assert.equal(s.wire.n, at.wire);
      assert.equal(s.active.length, 2, s.wire.text);
      assert.equal(s.wires.at(-1).now, true);
      assert.equal(s.wires.length, at.wire);
    }
    const next = move(report, at, 1);
    if (next === at) break;
    assert.deepEqual(move(report, next, -1), at, "back undoes next");
    at = next;
  }
  assert.equal(wires, report.conns.length);
  assert.equal(at.step, report.steps.length);
  assert.deepEqual([...kinds], report.steps.map((s) => s.kind));
});
