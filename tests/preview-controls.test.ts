import { test } from "node:test";
import assert from "node:assert/strict";
import { PlaybackGate, coversBuffer } from "../src/playback";
import { resizeCrop, moveCrop, type Corner } from "../src/crop";
test("play buffers before running, stalls without losing intention and resumes only when ready", () => {
  const gate = new PlaybackGate();
  assert.equal(gate.update(true, false, false), false);
  assert.equal(gate.buffering, true);
  assert.equal(gate.update(true, true, false), false);
  assert.equal(gate.update(true, true, true), true);
  assert.equal(gate.update(true, true, false), true);
  assert.equal(gate.update(true, false, false), false);
  assert.equal(gate.update(true, true, false), false);
  assert.equal(gate.update(true, true, true), true);
});
test("pause during buffering cancels automatic resume; seeking rearms buffering only for Play", () => {
  const gate = new PlaybackGate();
  gate.update(true, false, false);
  assert.equal(gate.update(false, false, false), false);
  assert.equal(gate.buffering, false);
  assert.equal(gate.update(false, true, true), false);
  assert.equal(gate.update(true, true, true), true);
  gate.reset();
  assert.equal(gate.update(true, true, false), false);
  gate.update(false, true, true);
  gate.reset();
  assert.equal(gate.update(false, true, true), false);
});
test("buffer coverage requires a contiguous interval, with small container timestamp tolerance", () => {
  const ranges = {
    length: 2,
    start: (i: number) => [0, 3][i],
    end: (i: number) => [1, 5][i],
  };
  assert.equal(coversBuffer(ranges, 0, 2), false);
  assert.equal(coversBuffer(ranges, 3, 5.01), true);
  assert.equal(coversBuffer(ranges, 0.5, 4), false);
});
test("all crop corners keep the opposite corner anchored and clamp inside the original", () => {
  const rect = { x: 0.2, y: 0.2, w: 0.6, h: 0.6 };
  for (const corner of ["nw", "ne", "sw", "se"] as Corner[]) {
    const out = resizeCrop(rect, corner, 0.1, 0.1);
    assert.ok(
      out.x >= 0 && out.y >= 0 && out.x + out.w <= 1 && out.y + out.h <= 1,
    );
    if (corner.includes("w")) assert.ok(Math.abs(out.x + out.w - 0.8) < 1e-9);
    else assert.equal(out.x, 0.2);
    if (corner.includes("n")) assert.ok(Math.abs(out.y + out.h - 0.8) < 1e-9);
    else assert.equal(out.y, 0.2);
    const clamp = resizeCrop(rect, corner, 10, -10);
    assert.ok(clamp.w >= 0.00999 && clamp.h >= 0.00999);
    assert.ok(
      clamp.x >= 0 &&
        clamp.y >= 0 &&
        clamp.x + clamp.w <= 1 &&
        clamp.y + clamp.h <= 1,
    );
  }
});
test("moving a crop preserves its size and cannot move outside the source", () => {
  const rect = { x: 0.2, y: 0.3, w: 0.5, h: 0.4 };
  assert.deepEqual(moveCrop(rect, 10, -10), { x: 0.5, y: 0, w: 0.5, h: 0.4 });
});
