// Reminders on the page: what rings, how it is sorted, and that times survive the date field.
import assert from "node:assert/strict";
import { test } from "node:test";
import { appFromHash, isApp } from "../src/workspace/apps.ts";
import { choiceOf, fromField, groups, ringing, toField, whenWords } from "../src/reminders/reminders.ts";

const NOW = new Date(2026, 11, 22, 20, 43).getTime() / 1000;
const r = (id, due, more = {}) => ({ id, text: id, about: "", repeat: "", every: 1, due, done: null, seen: null, ...more });

test("a card shows for what is due until it is done or put away, and again after a new due time", () => {
  const items = [r("late", NOW - 60), r("put-away", NOW - 60, { seen: NOW - 60 }), r("again", NOW - 5, { seen: NOW - 600 }),
    r("later", NOW + 60), r("task", null), r("finished", NOW - 60, { done: NOW })];
  assert.deepEqual(ringing(items, NOW).map((x) => x.id), ["late", "again"]);
  const g = groups(items, NOW);
  assert.deepEqual([g.due.length, g.coming.length, g.tasks.length, g.finished.length], [3, 1, 1, 1]);
});

test("a due time goes into the date field and comes back as the same day and time", () => {
  const due = new Date(2027, 0, 5, 7, 5).getTime() / 1000;
  assert.equal(toField(due), "2027-01-05T07:05");
  assert.deepEqual(fromField(toField(due)), { day: "2027-01-05", time: "07:05" });
  assert.deepEqual(fromField(toField(null)), {});
});

test("a repeat the menu can't show is kept, not changed", () => {
  assert.equal(choiceOf({ repeat: "month", every: 3 }), "month3");
  assert.equal(choiceOf({ repeat: "week", every: 2 }), "keep");
});

test("near days are said in words", () => {
  assert.match(whenWords(NOW + 86400, NOW, "en"), /^Tomorrow, /);
  assert.match(whenWords(new Date(2027, 0, 5, 9).getTime() / 1000, NOW, "en"), /2027/);
});

test("the pop-up's link opens the panel", () => {
  assert.equal(appFromHash("#reminders"), "reminders");
  assert.ok(isApp("reminders"));
});
