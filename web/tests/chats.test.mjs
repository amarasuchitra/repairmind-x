// Chats and projects: what stays, what a project holds, and what a repair keeps from its live call.
import assert from "node:assert/strict";
import { test } from "node:test";
import { LOOSE_KEPT, chatsIn, parseChats, parseProjects, parseRepair, repairFrom, touch } from "../src/workspace/chats.ts";

test("a chat keeps its first title and its project, and comes to the top", () => {
  let c = touch([], "a", "  fix  my fan ", "New chat", "p1", 1);
  c = touch(c, "b", "", "New chat", null, 2);
  c = touch(c, "a", "something else", "New chat", null, 3);
  assert.deepEqual(c, [{ id: "a", title: "fix my fan", at: 3, project: "p1" }, { id: "b", title: "New chat", at: 2 }]);
  assert.equal(touch(c, "b", "real words", "New chat", null, 4)[0].title, "real words");
});

test("old loose chats make room; a project's chats never do", () => {
  let c = touch([], "keep", "mine", "New chat", "p1", 0);
  for (let i = 0; i < LOOSE_KEPT + 5; i++) c = touch(c, `c${i}`, `chat ${i}`, "New chat", null, i);
  assert.equal(c.length, LOOSE_KEPT + 1);
  assert.deepEqual(chatsIn(c, "p1").map((x) => x.id), ["keep"]);
});

test("saved lists from before projects still load, and junk doesn't", () => {
  assert.equal(parseChats('[{"id":"a","title":"Old","at":1},null,{"x":1}]').length, 1);
  assert.deepEqual(parseChats("nope"), []);
  assert.equal(parseProjects('[{"id":"p","name":"Fan","kind":"repair","at":1},{"id":"q","name":"X","kind":"other"}]').length, 1);
});

test("a repair keeps only steps the mechanic gave, and none for a professional's job", () => {
  const step = (id, status) => ({ id, text: id, status, risk: "green", irreversible: [], source: "" });
  const view = { device: "Desk fan", diagnosis: "Loose blade", risk_level: "green", hazard: "", escalated: false,
    steps: [step("s1", "done"), step("s2", "active"), step("s3", "awaiting_confirmation")] };
  const r = repairFrom(view);
  assert.deepEqual(r.steps.map((s) => [s.id, s.done]), [["s1", true], ["s2", false]]);
  assert.deepEqual(parseRepair(JSON.stringify(r)), r);
  for (const over of [{ risk_level: "red" }, { hazard: "smoke" }, { escalated: true }]) {
    const x = repairFrom({ ...view, ...over });
    assert.equal(x.pro, true);
    assert.deepEqual(x.steps, []);
  }
  assert.equal(repairFrom({ ...view, device: "" }), null);
});
