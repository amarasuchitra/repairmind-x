// The voice lock's browser side: a steady id, and a WAV the server can read.
import assert from "node:assert/strict";
import { test } from "node:test";
import { voiceId, wavOf } from "../src/voice/voiceLock.ts";

test("the voice id is random, well formed and stays the same", () => {
  const id = voiceId();
  assert.match(id, /^[a-z0-9]{16,40}$/);
  assert.equal(voiceId(), id);
});

test("a recording becomes a 16-bit mono WAV, mixed down and clipped", async () => {
  const v = new DataView(await wavOf([new Float32Array([0, 1, 2]), new Float32Array([0, 0, 2])], 48000).arrayBuffer());
  const text = (at) => String.fromCharCode(...[0, 1, 2, 3].map((i) => v.getUint8(at + i)));
  assert.deepEqual([text(0), text(8), text(12), text(36)], ["RIFF", "WAVE", "fmt ", "data"]);
  assert.deepEqual([v.getUint16(22, true), v.getUint32(24, true), v.getUint16(34, true), v.getUint32(40, true)], [1, 48000, 16, 6]);
  assert.deepEqual([0, 1, 2].map((i) => v.getInt16(44 + i * 2, true)), [0, 16384, 32767]);
});
