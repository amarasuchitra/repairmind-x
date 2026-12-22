import assert from "node:assert/strict";
import { test } from "node:test";
import { generalModel } from "../src/hologram/devices.ts";
import { readStep } from "../src/hologram/scene.ts";
import { heldWork, showSteps, stepList } from "../src/workspace/chats.ts";

const wheel = generalModel("bicycle tyre").parts;
const acts = (s) => readStep(s, wheel).acts.map((a) => `${a.name} ${a.act}`);

test("a bicycle tyre has its own shape, and its steps move the right part", () => {
  for (const d of ["bicycle", "Bike wheel", "flat tire", "inner tube puncture"]) assert.equal(generalModel(d).family, "bicycle wheel", d);
  for (const d of ["motorbike", "car steering wheel", "desk fan", "laptop"]) assert.notEqual(generalModel(d).family, "bicycle wheel", d);
  assert.deepEqual(acts("Pull the inner tube straight out from the tyre, opposite the valve stem."), ["inner_tube off"]);
  assert.deepEqual(acts("Unscrew the valve cap."), ["valve_cap off"]);
  assert.deepEqual(acts("Lift the tyre off the rim."), ["tyre off"]);
  assert.deepEqual(acts("Put the tube back in the tyre."), ["inner_tube on"]);
});

test("steps from a conversation add up on one device, and an earlier one can be shown again", () => {
  let r = showSteps(null, "bicycle wheel", ["Unscrew the valve cap."]);
  r = showSteps(r, "Bicycle tyre", ["Lift the tyre off the rim."]);
  assert.equal(r.device, "bicycle wheel");
  assert.deepEqual(r.steps.map((s) => s.done), [true, false]);
  r = showSteps(r, "bicycle wheel", ["unscrew the valve cap"]);
  assert.deepEqual(r.steps.map((s) => s.done), [false, false]);
  assert.deepEqual(showSteps(r, "desk fan", ["Remove the front guard."]).steps.map((s) => s.text), ["Remove the front guard."]);
  assert.equal(showSteps(null, "desk fan", []).steps.length, 0);
});

test("steps are read as a sentence, lines or a list", () => {
  assert.deepEqual(stepList("Lift the tyre."), ["Lift the tyre."]);
  assert.deepEqual(stepList("1. Lift the tyre.\n2) Pull the tube."), ["Lift the tyre.", "Pull the tube."]);
  assert.deepEqual(stepList('["a b","c d"]'), ["a b", "c d"]);
  assert.deepEqual(stepList(""), []);
});

test("a chat that was never typed in is kept only when it holds work", () => {
  const keys = { project: "p", repair: "r" };
  assert.equal(heldWork({ p: JSON.stringify({ name: "Lamp", parts: [{}] }) }, keys), "Lamp");
  assert.equal(heldWork({ p: JSON.stringify({ name: "Lamp", parts: [] }) }, keys), "");
  assert.equal(heldWork({ r: JSON.stringify({ device: "Fan" }) }, keys), "Fan");
  assert.equal(heldWork({ p: "{broken" }, keys), "");
});
