import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createProject,
  newClip,
  arrange,
  History,
  TICKS,
  validate,
  duration,
  type Asset,
} from "../src/core.js";
const asset: Asset = {
  id: "image",
  name: "image.png",
  path: "media/image.png",
  kind: "image",
  duration: 0,
  width: 64,
  height: 64,
  audio: false,
};
function project() {
  const p = createProject("Test", 1280, 720);
  p.assets.push(asset);
  return p;
}
test("new stills use five seconds and arranged tracks remain contiguous", () => {
  let p = project();
  const a = newClip(asset),
    b = newClip(asset);
  p = arrange(p, a, 0, 0);
  p = arrange(p, b, 0, 0);
  assert.deepEqual(
    p.tracks[0].map((c) => c.id),
    [b.id, a.id],
  );
  assert.equal(p.tracks[0][1].start, 5 * TICKS);
  p = arrange(p, b, 1, 0);
  assert.equal(p.tracks[0][0].start, 0);
  assert.equal(p.tracks[1][0].start, 0);
});
test("one arrangement operation is one undo and redo revision", () => {
  const h = new History(project());
  h.commit(arrange(h.project, newClip(asset), 0, 0));
  assert.equal(h.project.revision, 1);
  h.undo();
  assert.equal(h.project.tracks[0].length, 0);
  assert.equal(h.project.revision, 2);
  h.redo();
  assert.equal(h.project.tracks[0].length, 1);
  assert.equal(h.project.revision, 3);
});
test("lock persists across undo and rejects arrangement", () => {
  const h = new History(project());
  h.commit({ ...h.project, arrangementLocked: true });
  h.undo();
  assert.equal(h.project.arrangementLocked, true);
  assert.throws(() => arrange(h.project, newClip(asset), 0, 0), /locked/);
});
test("schema rejects unknown versions, traversal, overlap, invalid crop and speed", () => {
  const p = arrange(project(), newClip(asset), 0, 0);
  for (const mutate of [
    (p: any) => (p.schemaVersion = 2),
    (p: any) => (p.assets[0].path = "../secret"),
    (p: any) => p.tracks[0].push({ ...p.tracks[0][0], id: "other" }),
    (p: any) => (p.tracks[0][0].crop.w = 2),
    (p: any) => (p.tracks[0][0].speed = 0),
  ]) {
    const n = structuredClone(p);
    mutate(n);
    assert.throws(() => validate(n));
  }
});
test("speed duration uses integer ticks", () => {
  const c = newClip({ ...asset, kind: "video", duration: 30001 });
  c.speed = 2;
  assert.equal(duration(c), 15001);
});
import { frameAt, nearbyClips } from "../src/composition.js";
test("composition uses half-open clip boundaries, track stacking and source speed", () => {
  const p = project();
  const low = newClip(asset),
    top = newClip(asset);
  top.start = TICKS;
  top.speed = 2;
  top.imageDuration = TICKS;
  p.tracks[0].push(low);
  p.tracks[3].push(top);
  assert.deepEqual(
    frameAt(p, TICKS).map((f) => f.clip.id),
    [low.id, top.id],
  );
  assert.equal(frameAt(p, TICKS + 15000)[1].sourceSeconds, 1);
  assert.equal(frameAt(p, 2 * TICKS).length, 1);
});
test("indexed lookup matches the scan across layers, adjacent cuts, gaps and reverse seeks", () => {
  const p = project();
  for (const [layer, starts] of [
    [0, [0, 10, 25]],
    [3, [5, 15]],
  ] as const)
    for (const start of starts)
      p.tracks[layer].push({ ...newClip(asset), start, imageDuration: 10 });
  for (let tick = 36; tick >= -1; tick--) {
    assert.deepEqual(
      nearbyClips(p.tracks, tick),
      frameAt(p, tick).map((f) => f.clip),
    );
    const expected = p.tracks.flatMap((track) => {
      const active = track.filter(
        (c) => c.start <= tick && c.start + duration(c) > tick,
      );
      const next = track.find((c) => c.start > tick && c.start <= tick + 12);
      return next ? [...active, next] : active;
    });
    assert.deepEqual(nearbyClips(p.tracks, tick, tick + 12), expected);
  }
});
test("opaque IDs cannot escape thumbnail or media directories", () => {
  const p = project();
  p.assets[0].id = "../../escape";
  assert.throws(() => validate(p));
});

test("removing an asset removes all uses and music, and undo restores them", async () => {
  const { removeAsset } = await import("../src/core");
  const p = project();
  p.assets[0].kind = "video";
  p.assets[0].audio = true;
  p.assets[0].duration = TICKS;
  p.tracks[0].push(newClip(p.assets[0]));
  p.music = {
    assetId: p.assets[0].id,
    start: 0,
    sourceIn: 0,
    sourceOut: TICKS,
    volume: 1,
    muted: false,
  };
  const h = new History(p);
  h.commit(removeAsset(p, p.assets[0].id));
  assert.equal(h.project.assets.length, 0);
  assert.equal(h.project.tracks.flat().length, 0);
  assert.equal(h.project.music, null);
  h.undo();
  assert.equal(h.project.assets.length, 1);
  assert.equal(h.project.tracks.flat().length, 1);
  assert.ok(h.project.music);
});
