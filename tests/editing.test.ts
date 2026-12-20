import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createProject,
  newClip,
  arrange,
  split,
  trim,
  moveClips,
  removeClips,
  updateClip,
  removeGap,
  gapAt,
  snapTick,
  insertClipCopies,
  snapClipMove,
  History,
  TICKS,
  validate,
  projectDuration,
  type Asset,
} from "../src/core";
import { mixGain } from "../src/audio";
const video: Asset = {
  id: "video",
  name: "v.webm",
  path: "media/v.webm",
  kind: "video",
  duration: 20 * TICKS,
  width: 64,
  height: 64,
  audio: true,
};
const sound: Asset = {
  ...video,
  id: "audio",
  name: "s.wav",
  path: "media/s.wav",
  kind: "audio",
  duration: 30 * TICKS,
};
function fixture() {
  const p = createProject("Editor", 64, 64);
  p.assets = [video, sound];
  const c = newClip(video);
  c.sourceOut = 10 * TICKS;
  return arrange(p, c, 0, 0);
}
test("split translates source time at every offered speed and skips boundaries", () => {
  for (const speed of [0.25, 0.5, 1, 1.5, 2]) {
    let p = fixture();
    const c = p.tracks[0][0];
    c.speed = speed;
    c.sourceIn = 2 * TICKS;
    c.sourceOut = 8 * TICKS;
    const n = split(p, TICKS);
    assert.equal(n.tracks[0].length, 2);
    assert.equal(n.tracks[0][0].sourceOut, (2 + speed) * TICKS);
    assert.equal(n.tracks[0][1].sourceIn, (2 + speed) * TICKS);
    assert.equal(n.tracks[0][1].start, TICKS);
    assert.equal(split(n, TICKS), n);
    assert.equal(n.arrangementLocked, true);
    assert.equal(p.arrangementLocked, false);
  }
});
test("trim respects source bounds, keeps following clips fixed and rejects collisions", () => {
  let p = fixture();
  const c = p.tracks[0][0];
  p = trim(p, c.id, "left", 2 * TICKS);
  assert.equal(p.tracks[0][0].sourceIn, 2 * TICKS);
  assert.equal(p.tracks[0][0].start, 2 * TICKS);
  assert.throws(() => trim(p, c.id, "left", -TICKS));
  assert.throws(() => trim(p, c.id, "right", 21 * TICKS));
  p = trim(p, c.id, "right", 6 * TICKS);
  assert.equal(p.tracks[0][0].sourceOut, 6 * TICKS);
});
test("group moves preserve relative offsets, validate whole drop and undo once", () => {
  const p = fixture(),
    a = p.tracks[0][0],
    b = { ...structuredClone(a), id: "b", start: 2 * TICKS };
  p.tracks[1].push(b);
  const h = new History(p);
  h.commit(moveClips(p, [a.id, b.id], 3 * TICKS, 1));
  assert.equal(h.project.tracks[1][0].start, 3 * TICKS);
  assert.equal(h.project.tracks[2][0].start, 5 * TICKS);
  h.undo();
  assert.equal(h.project.tracks[0][0].start, 0);
  assert.equal(h.project.arrangementLocked, true);
  assert.throws(() => moveClips(p, [a.id], -1, 0));
  assert.throws(() => moveClips(p, [a.id, b.id], 0, 3));
  const blocker = { ...structuredClone(a), id: "block", start: 0 };
  p.tracks[2].push(blocker);
  assert.throws(() => moveClips(p, [a.id, b.id], 0, 1));
  assert.equal(p.tracks[0][0].start, 0);
});
test("speed rejects next-clip collisions, deletion leaves gap and gap closes only one track", () => {
  let p = fixture();
  const a = p.tracks[0][0],
    b = { ...structuredClone(a), id: "b", start: 12 * TICKS };
  p.tracks[0].push(b);
  p.tracks[1].push({ ...structuredClone(a), id: "other", start: 8 * TICKS });
  assert.throws(() => updateClip(p, a.id, { speed: 0.5 }));
  p = removeClips(p, [a.id]);
  assert.equal(p.tracks[0][0].start, 12 * TICKS);
  assert.deepEqual(gapAt(p, 0, TICKS), { start: 0, end: 12 * TICKS });
  p = removeGap(p, 0, TICKS);
  assert.equal(p.tracks[0][0].start, 0);
  assert.equal(p.tracks[1][0].start, 8 * TICKS);
  assert.equal(gapAt(p, 0, 20 * TICKS), null);
});
test("snapping uses a constant pixel threshold at every zoom", () => {
  const p = fixture();
  for (const zoom of [10, 70, 400]) {
    assert.equal(
      snapTick(10 * TICKS + (7 * TICKS) / zoom, p, 3 * TICKS, zoom),
      10 * TICKS,
    );
    assert.notEqual(
      snapTick(10 * TICKS + (10 * TICKS) / zoom, p, 3 * TICKS, zoom),
      10 * TICKS,
    );
  }
});
test("crop validation and volume bounds; mute retains volume; music contributes duration", () => {
  const p = fixture(),
    id = p.tracks[0][0].id;
  assert.throws(() =>
    updateClip(p, id, { crop: { x: 0.8, y: 0, w: 0.5, h: 1 } }),
  );
  assert.throws(() => updateClip(p, id, { volume: 2.1 }));
  let n = updateClip(p, id, { volume: 1.7, muted: true }, false);
  assert.equal(n.tracks[0][0].volume, 1.7);
  assert.equal(n.arrangementLocked, false);
  n.music = {
    assetId: sound.id,
    start: 12 * TICKS,
    sourceIn: 0,
    sourceOut: 5 * TICKS,
    volume: 2,
    muted: false,
  };
  validate(n);
  assert.equal(projectDuration(n), 17 * TICKS);
  assert.equal(mixGain(n), 0.5);
  n.music.sourceOut = 31 * TICKS;
  assert.throws(() => validate(n));
});
test("mix headroom accounts for overlap rather than unrelated clips", () => {
  let p = fixture();
  const c = p.tracks[0][0];
  p.tracks[0].push({ ...structuredClone(c), id: "later", start: 10 * TICKS });
  assert.equal(mixGain(p), 1);
  p.tracks[1].push({ ...structuredClone(c), id: "overlap", volume: 2 });
  assert.equal(mixGain(p), 1 / 3);
});

test("paste inserts at the playhead, splits the crossed clip and shifts following clips", () => {
  const p = fixture();
  const a = p.tracks[0][0];
  a.videoFadeIn = TICKS;
  a.videoFadeOut = TICKS;
  const following = {
    ...structuredClone(a),
    id: "following",
    start: 10 * TICKS,
    sourceOut: 4 * TICKS,
  };
  delete following.videoFadeIn;
  delete following.videoFadeOut;
  p.tracks[0].push(following);
  p.tracks[1].push({ ...structuredClone(a), id: "other-track" });
  const copied = {
    ...structuredClone(a),
    id: "copied",
    start: 0,
    sourceIn: 2 * TICKS,
    sourceOut: 4 * TICKS,
    volume: 0.5,
    crop: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 },
  };
  delete copied.videoFadeIn;
  delete copied.videoFadeOut;
  const { project: n, ids } = insertClipCopies(
    p,
    [{ clip: copied, track: 0, offset: 0 }],
    5 * TICKS,
  );
  assert.deepEqual(
    n.tracks[0].map((c) => [
      c.start / TICKS,
      (c.start + (c.sourceOut - c.sourceIn) / c.speed) / TICKS,
    ]),
    [
      [0, 5],
      [5, 7],
      [7, 12],
      [12, 16],
    ],
  );
  const inserted = n.tracks[0][1];
  assert.equal(inserted.id, ids[0]);
  assert.notEqual(inserted.id, copied.id);
  assert.equal(inserted.sourceIn, 2 * TICKS);
  assert.equal(inserted.volume, 0.5);
  assert.deepEqual(inserted.crop, copied.crop);
  // The split keeps the original fade-in on the left part and the original
  // fade-out on the right part; the new cut itself is a hard edit.
  assert.equal(n.tracks[0][0].videoFadeIn, TICKS);
  assert.equal(n.tracks[0][0].videoFadeOut, undefined);
  assert.equal(n.tracks[0][2].videoFadeIn, undefined);
  assert.equal(n.tracks[0][2].videoFadeOut, TICKS);
  assert.equal(n.tracks[0][2].sourceIn, 5 * TICKS);
  // Only the receiving track ripples; the original project is untouched.
  assert.equal(n.tracks[1][0].start, 0);
  assert.equal(p.tracks[0].length, 2);
  assert.equal(p.tracks[0][1].start, 10 * TICKS);
});
test("paste in a gap and multi-track copies shift only their own tracks by the block span", () => {
  const p = fixture();
  const a = p.tracks[0][0];
  a.sourceOut = 2 * TICKS;
  p.tracks[0].push({
    ...structuredClone(a),
    id: "later",
    start: 8 * TICKS,
  });
  p.tracks[1].push({
    ...structuredClone(a),
    id: "overlay",
    start: 8 * TICKS,
  });
  const { project: n, ids } = insertClipCopies(
    p,
    [
      { clip: structuredClone(a), track: 0, offset: 0 },
      { clip: structuredClone(a), track: 1, offset: 3 * TICKS },
    ],
    4 * TICKS,
  );
  assert.equal(ids.length, 2);
  assert.deepEqual(
    n.tracks[0].map((c) => c.start / TICKS),
    [0, 4, 13],
  );
  assert.deepEqual(
    n.tracks[1].map((c) => c.start / TICKS),
    [7, 13],
  );
  assert.throws(() => insertClipCopies(p, [], 0));
  assert.throws(() =>
    insertClipCopies(p, [{ clip: a, track: 4, offset: 0 }], 0),
  );
  assert.throws(() =>
    insertClipCopies(p, [{ clip: a, track: 0, offset: 0 }], -1),
  );
});
test("duplicate inserts directly right of the clip and shifts following clips", () => {
  const p = fixture();
  const a = p.tracks[0][0];
  a.sourceOut = 3 * TICKS;
  p.tracks[0].push({ ...structuredClone(a), id: "next", start: 3 * TICKS });
  const { project: n, ids } = insertClipCopies(
    p,
    [{ clip: a, track: 0, offset: 0 }],
    a.start + 3 * TICKS,
  );
  assert.deepEqual(
    n.tracks[0].map((c) => [
      c.id === ids[0] ? "duplicate" : c.id,
      c.start / TICKS,
    ]),
    [
      [a.id, 0],
      ["duplicate", 3],
      ["next", 6],
    ],
  );
});

test("move snapping docks both the left and the right edge of the selection", () => {
  const p = fixture();
  const a = p.tracks[0][0]; // 0-10 s
  p.tracks[1].push({
    ...structuredClone(a),
    id: "neighbor",
    start: 20 * TICKS,
    sourceOut: 5 * TICKS,
  }); // 20-25 s
  const zoom = 70; // threshold is 8/70 s
  // Right edge (10 s) docks to the neighbor's start (20 s).
  assert.equal(
    snapClipMove(p, [a.id], 9.95 * TICKS, 3 * TICKS, zoom),
    10 * TICKS,
  );
  // Right edge docks to the playhead.
  assert.equal(
    snapClipMove(p, [a.id], 1.95 * TICKS, 12 * TICKS, zoom),
    2 * TICKS,
  );
  // Left edge still docks to a clip end, here the neighbor's end at 25 s.
  assert.equal(
    snapClipMove(p, [a.id], 24.95 * TICKS, 3 * TICKS, zoom),
    25 * TICKS,
  );
  // Beyond the threshold nothing snaps, and the start clamps to zero.
  assert.equal(
    snapClipMove(p, [a.id], 9.8 * TICKS, 3 * TICKS, zoom),
    Math.round(9.8 * TICKS),
  );
  assert.equal(snapClipMove(p, [a.id], -5 * TICKS, 3 * TICKS, zoom), 0);
  // A group snaps by its combined bounds, not by the dragged clip alone.
  const b = {
    ...structuredClone(a),
    id: "grouped",
    start: 12 * TICKS,
    sourceOut: 3 * TICKS,
  };
  p.tracks[2].push(b); // group bounds 0-15 s
  assert.equal(
    snapClipMove(p, [a.id, b.id], 4.95 * TICKS, 3 * TICKS, zoom),
    5 * TICKS,
  );
});
