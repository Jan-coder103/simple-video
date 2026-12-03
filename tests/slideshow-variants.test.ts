import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isCutVariant,
  slideshowFrames,
  type BeatGrid,
  type CutVariant,
} from "../src/slideshow-beats";

const styles: CutVariant[] = ["calm", "dynamic", "strong"];

const uneven: BeatGrid = {
  loopSeconds: 9.5,
  beats: [
    [6, 0.18],
    [16, 0.95],
    [27, 0.32],
    [42, 0.2],
    [58, 0.4],
    [73, 0.94],
    [91, 0.3],
    [110, 0.6],
    [128, 0.31],
    [148, 0.98],
    [163, 0.39],
    [184, 0.2],
    [201, 0.95],
    [224, 0.26],
    [241, 0.4],
    [257, 0.95],
    [275, 0.17],
  ].map(([frame, strength]) => ({ time: frame / 30, strength })),
};

function assertFramePlan(
  cuts: number[],
  count: number,
  step: number,
  minHold: number,
  maxHold: number,
) {
  assert.equal(cuts.length, count + 1);
  assert.equal(cuts[0], 0);
  assert.equal(cuts.at(-1), count * step);
  assert.ok(cuts.every(Number.isInteger));
  assert.ok(
    cuts.slice(1).every((cut, i) => {
      const hold = cut - cuts[i];
      return (
        hold >= Math.ceil(step * minHold) && hold <= Math.floor(step * maxHold)
      );
    }),
    "each still has a bounded positive duration",
  );
}

test("all three styles make distinct timing choices on the same accented grid", () => {
  const count = 12;
  const calm = slideshowFrames(count, 1, uneven, "calm");
  const dynamic = slideshowFrames(count, 1, uneven, "dynamic");
  const strong = slideshowFrames(count, 1, uneven, "strong");
  assert.notDeepEqual(calm, dynamic);
  assert.notDeepEqual(calm, strong);
  assert.notDeepEqual(dynamic, strong);
  assertFramePlan(calm, count, 30, 0.72, 1.28);
  assertFramePlan(dynamic, count, 30, 0.42, 1.8);
  assertFramePlan(strong, count, 30, 0.5, 1.65);

  const offsets = (cuts: number[]) =>
    cuts.map((frame, i) => Math.abs(frame - i * 30));
  assert.ok(Math.max(...offsets(calm)) <= 7);
  assert.ok(Math.max(...offsets(dynamic)) > Math.max(...offsets(calm)));
  const strongFrames = new Set(
    uneven.beats
      .filter((beat) => beat.strength >= 0.72)
      .flatMap((beat) =>
        [0, 1].map((loop) =>
          Math.round((beat.time + loop * uneven.loopSeconds) * 30),
        ),
      ),
  );
  for (const [i, frame] of strong.entries()) {
    if (frame !== i * 30) assert.ok(strongFrames.has(frame));
  }
  assert.ok(
    strong.some((frame, i) => frame >= 9.5 * 30 && frame !== i * 30),
    "accent offsets repeat on the real soundtrack loop",
  );
});

test("styles fall back to fixed frames with no reliable signal or no allowed accents", () => {
  const expected = [0, 30, 60, 90, 120];
  const weak = {
    ...uneven,
    beats: uneven.beats.map((b) => ({ ...b, strength: 0.02 })),
  };
  const middle = {
    ...uneven,
    beats: uneven.beats.map((b) => ({ ...b, strength: 0.4 })),
  };
  for (const style of styles) {
    assert.ok(isCutVariant(style));
    assert.deepEqual(slideshowFrames(4, 1, undefined, style), expected);
    assert.deepEqual(slideshowFrames(4, 1, weak, style), expected);
    assert.deepEqual(slideshowFrames(1, 1, uneven, style), [0, 30]);
    assert.deepEqual(slideshowFrames(0, 1, uneven, style), [0]);
    assert.deepEqual(
      slideshowFrames(
        4,
        1,
        { ...uneven, beats: uneven.beats.slice(0, 3) },
        style,
      ),
      expected,
    );
  }
  assert.deepEqual(slideshowFrames(4, 1, middle, "strong"), expected);
  for (const wrong of [undefined, null, [], "balanced", "Dynamic"]) {
    assert.equal(isCutVariant(wrong), false);
  }
});

test("keeps all 100 frame-aligned slots at every preset and leaves original beat sync unchanged", () => {
  const holdBounds = [
    [0.72, 1.28],
    [0.42, 1.8],
    [0.5, 1.65],
  ];
  for (const seconds of [0.5, 1, 2, 3, 5]) {
    for (const [i, style] of styles.entries()) {
      assertFramePlan(
        slideshowFrames(100, seconds, uneven, style),
        100,
        seconds * 30,
        holdBounds[i][0],
        holdBounds[i][1],
      );
    }
  }
  // Existing projects with Sync to beat and no chosen variant keep these cuts.
  assert.deepEqual(
    slideshowFrames(12, 1, uneven),
    [0, 27, 58, 91, 110, 148, 184, 201, 241, 275, 301, 327, 360],
  );
});
