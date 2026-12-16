// Full-resolution photo requests: sizing and request parsing (the capture itself needs a browser).
import assert from "node:assert/strict";
import { test } from "node:test";
import { fitSize, parsePhotoRequest, MAX_SIDE } from "../src/photo/still.ts";

test("big photos shrink to the max side, small ones are left alone", () => {
  assert.deepEqual(fitSize(4000, 3000), { w: MAX_SIDE, h: 1800 });
  assert.deepEqual(fitSize(1280, 720), { w: 1280, h: 720 });
});

test("only well-formed requests are answered", () => {
  assert.equal(parsePhotoRequest('{"id": 3, "purpose": "label"}'), 3);
  assert.equal(parsePhotoRequest('{"id": "3"}'), null);
  assert.equal(parsePhotoRequest('{"id": -1}'), null);
  assert.equal(parsePhotoRequest("{partial"), null);
});
