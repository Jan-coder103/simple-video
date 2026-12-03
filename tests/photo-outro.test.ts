import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createProject, newClip, TICKS, validate } from "../src/core";
import { planPhotoOutro, isPhotoOutro, photoCrop } from "../src/photo-outro";
import { exportProject, probe, run, runBytes } from "../server/media";

test("photo wall uses a late accented beat, includes an older favorite, and staggers its tiles", () => {
  const sources = Array.from({ length: 12 }, (_, i) => ({ id: "p" + i }));
  const grid = {
    loopSeconds: 4,
    beats: [
      { time: 0.5, strength: 0.5 },
      { time: 1.15, strength: 0.83 },
      { time: 1.35, strength: 0.6 },
      { time: 1.49, strength: 0.78 },
      { time: 2.5, strength: 1 },
    ],
  };
  const plan = planPhotoOutro(sources, "p0", 1280, 720, 180, grid)!;
  // 4 + 1.35 is in range but weak; 4 + 1.49 is outside the allowed last 18 frames
  // (after rounding), so the qualifying strong beat wins.
  assert.equal(plan.startFrame, 155);
  assert.equal(plan.endFrame, 180);
  assert.equal(plan.tiles.length, 9);
  assert.equal(plan.tiles[0].assetId, "p0");
  assert.equal(plan.tiles[0].showFrame, 155);
  assert.ok(
    plan.tiles[0].width * plan.tiles[0].height >
      Math.max(...plan.tiles.slice(1).map((t) => t.width * t.height)),
  );
  assert.equal(new Set(plan.tiles.map((t) => t.assetId)).size, 9);
  assert.ok(plan.tiles.at(-1)!.showFrame < plan.endFrame);
  assert.ok(isPhotoOutro(plan, 1280, 720));
  assert.deepEqual(
    planPhotoOutro(sources, "missing", 1280, 720, 180)?.tiles[0].assetId,
    "p11",
  );
  assert.deepEqual(photoCrop(160, 80, 60, 60), { x: 40, y: 0, w: 80, h: 80 });
});

test("photo wall leaves the first half of short projects intact and bounds external plans", () => {
  const images = [{ id: "a" }, { id: "b" }];
  assert.equal(planPhotoOutro(images, undefined, 64, 64, 10), undefined);
  const plan = planPhotoOutro(images, undefined, 96, 64, 30)!;
  assert.equal(plan.startFrame, 15);
  assert.ok(isPhotoOutro(plan, 96, 64));
  assert.ok(!isPhotoOutro({ ...plan, endFrame: 900 }, 96, 64));
  assert.ok(
    !isPhotoOutro({ ...plan, tiles: [plan.tiles[0], plan.tiles[0]] }, 96, 64),
  );
  assert.ok(
    !isPhotoOutro(
      { ...plan, tiles: [plan.tiles[0], { ...plan.tiles[1], width: 999 }] },
      96,
      64,
    ),
  );
});

test("native export shows each photo tile on its planned output frame and keeps exact video length", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "photo-outro-"));
  try {
    await fs.mkdir(path.join(root, "media"));
    const p = createProject("Photo wall", 96, 64);
    for (const [id, color] of [
      ["base", "blue"],
      ["favorite", "red"],
      ["side", "lime"],
    ]) {
      const file = path.join(root, "media", id + ".png");
      await run("ffmpeg", [
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        `color=${color}:s=96x64`,
        "-frames:v",
        "1",
        file,
      ]);
      p.assets.push({
        ...(await probe(file)),
        id,
        name: id + ".png",
        path: "media/" + id + ".png",
      });
    }
    const audio = path.join(root, "media", "music.mp3");
    await run("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "sine=440:d=1",
      audio,
    ]);
    p.assets.push({
      ...(await probe(audio)),
      id: "music",
      name: "music.mp3",
      path: "media/music.mp3",
    });
    p.tracks[0].push({ ...newClip(p.assets[0]), imageDuration: 2 * TICKS });
    p.music = {
      assetId: "music",
      start: 0,
      sourceIn: 0,
      sourceOut: 2 * TICKS,
      loop: true,
      volume: 1,
      muted: false,
    };
    const plan = planPhotoOutro(p.assets.slice(1, 3), "favorite", 96, 64, 60)!;
    p.photoOutro = plan;
    validate(p);
    const target = path.join(root, "out.mp4");
    await exportProject(p, root, target, { format: "h264-mp4" });
    const data = await runBytes("ffmpeg", [
      "-v",
      "error",
      "-i",
      target,
      "-pix_fmt",
      "rgb24",
      "-f",
      "rawvideo",
      "-",
    ]);
    assert.equal(data.length, 60 * 96 * 64 * 3);
    const pixel = (frame: number, x: number, y: number) => {
      const at = ((frame * 64 + y) * 96 + x) * 3;
      return [...data.subarray(at, at + 3)];
    };
    const [main, side] = plan.tiles;
    const at = (frame: number, tile: typeof main) =>
      pixel(
        frame,
        tile.x + Math.floor(tile.width / 2),
        tile.y + Math.floor(tile.height / 2),
      );
    assert.ok(at(plan.startFrame - 1, main)[2] > 170);
    assert.ok(
      at(plan.startFrame, main)[0] > 170,
      String(at(plan.startFrame, main)),
    );
    assert.ok(
      at(side.showFrame - 1, side).every((v) => v < 60),
      String(at(side.showFrame - 1, side)),
    );
    assert.ok(
      at(side.showFrame, side)[1] > 170,
      String(at(side.showFrame, side)),
    );
    assert.ok(at(59, main)[0] > 170 && at(59, side)[1] > 170);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
