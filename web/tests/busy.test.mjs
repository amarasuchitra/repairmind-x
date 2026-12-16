// The "checking" status shown while a slow check runs during a call.
import assert from "node:assert/strict";
import { test } from "node:test";
import { activeBusy } from "../src/hud/busy.ts";

const m = (id, kind, busy) => JSON.stringify({ id, kind, busy });

test("shows a running check and clears it when it ends", () => {
  assert.equal(activeBusy([]), null);
  assert.equal(activeBusy([m("read_label", "label", true)]), "label");
  assert.equal(activeBusy([m("read_label", "label", true), m("read_label", "label", false)]), null);
});

test("the newest running check wins, and an earlier one shows again when the newer ends", () => {
  const start = [m("safety_review", "review", true), m("point_at", "point", true)];
  assert.equal(activeBusy(start), "point");
  assert.equal(activeBusy([...start, m("point_at", "point", false)]), "review");
});

test("ignores partial streams and unknown kinds", () => {
  assert.equal(activeBusy(['{"id": "x", "ki', m("x", "hack", true)]), null);
});
