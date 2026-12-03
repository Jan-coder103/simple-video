import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { detectImpacts } from "../server/music-impacts";
import { analyzeBeatFile, sampleRate } from "../server/beat-analysis";
import { exportProject, probe, run, runBytes } from "../server/media";
import { createProject, projectDuration, TICKS, validate } from "../src/core";
import { impactFrames } from "../src/music-impacts";
import { buildSlideshow } from "../src/slideshow";
import { Store } from "../server/storage";

function music(scale: (t: number) => number) {
  return Float32Array.from({ length: 10 * sampleRate }, (_, i) => {
    const t = i / sampleRate;
    return (
      scale(t) *
      (0.55 * Math.sin(2 * Math.PI * 62 * t) +
        0.21 * Math.sin(2 * Math.PI * 622 * t))
    );
  });
}
test("finds drops and a build without firing on silence, a steady mix or each kick", () => {
  const drops = detectImpacts(
    music((t) => ((t >= 3 && t < 5) || (t >= 7 && t < 9) ? 0.85 : 0.1)),
    sampleRate,
  );
  assert.equal(drops.length, 2);
  assert.ok(
    Math.abs(drops[0] - 3) <= 1 / 30 && Math.abs(drops[1] - 7) <= 1 / 30,
  );
  const ramp = detectImpacts(
    music((t) => 0.1 + 0.75 * Math.max(0, Math.min(1, (t - 3) / 1.4))),
    sampleRate,
  );
  assert.equal(ramp.length, 1);
  assert.ok(ramp[0] >= 3 && ramp[0] < 4.4);
  for (const curve of [
    () => 0,
    () => 0.6,
    (t: number) => (t >= 3 && t < 3.06 ? 1 : 0),
    (t: number) => Math.exp(-(t % 0.5) * 55),
  ])
    assert.deepEqual(detectImpacts(music(curve), sampleRate), []);
});
test("loops by decoded audio duration, caps frequency across seams and trims to the slideshow", () => {
  assert.deepEqual(impactFrames([0.7], 2.4, 225), [21, 165]);
  assert.deepEqual(impactFrames([0.7, 3.75], 4.5, 270), [21, 113, 248]);
  assert.deepEqual(impactFrames([0.7], 2.4, 21), []);
});
test("FFmpeg decodes a drop and applies only enabled effects at exact output frames", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "drop-export-"));
  try {
    await fs.mkdir(path.join(root, "media"));
    const p = createProject("Drops", 64, 64);
    const image = { id: "image", name: "image.png", path: "media/image.png" };
    const source = path.join(root, image.path);
    await run("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=black:s=64x64,drawbox=x=0:y=0:w=32:h=64:c=white:t=fill",
      "-frames:v",
      "1",
      source,
    ]);
    p.assets.push({ ...image, ...(await probe(source)) });
    const music = { id: "song", name: "song.mp3", path: "media/song.mp3" };
    const song = path.join(root, music.path);
    await run("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "aevalsrc=(0.55*sin(2*PI*62*t)+0.21*sin(2*PI*622*t))*if(lt(t\\,2)\\,0.10\\,0.85):s=44100:d=3",
      "-c:a",
      "libmp3lame",
      song,
    ]);
    p.assets.push({ ...music, ...(await probe(song)) });
    const grid = await analyzeBeatFile(song, root);
    assert.equal(grid.impacts?.length, 1, JSON.stringify(grid));
    const hit = Math.round(grid.impacts![0] * 30);
    assert.ok(Math.abs(hit - 60) <= 1);
    const store = new Store(root);
    for (const [mode, flash, shake] of [
      ["flash", true, false],
      ["shake", false, true],
      ["both", true, true],
    ] as const) {
      p.slideshow = {
        seconds: 5,
        selected: [],
        musicId: music.id,
        beatGrid: grid,
        flash,
        shake,
      };
      const built = buildSlideshow(p);
      assert.equal(projectDuration(built), 5 * TICKS);
      assert.deepEqual(built.impactEffects?.frames, [hit]);
      if (mode === "both") {
        await store.save(built);
        assert.deepEqual(
          (await store.read()).impactEffects,
          built.impactEffects,
        );
        delete built.slideshow; // hand-off keeps effects
        const invalid = structuredClone(built);
        invalid.impactEffects!.frames.push(hit + 1);
        assert.throws(() => validate(invalid), /Invalid music impact/);
      }
      const out = path.join(root, mode + ".mp4");
      await exportProject(built, root, out, { format: "h264-mp4" });
      const raw = await runBytes("ffmpeg", [
        "-v",
        "error",
        "-i",
        out,
        "-pix_fmt",
        "rgb24",
        "-f",
        "rawvideo",
        "-",
      ]);
      assert.equal(raw.length / (64 * 64 * 3), 150);
      const pixel = (frame: number, x: number) =>
        raw[((frame * 64 + 32) * 64 + x) * 3];
      assert.ok(pixel(hit - 1, 50) < 8 && pixel(hit + 5, 50) < 8, mode);
      assert.ok(
        flash
          ? pixel(hit, 50) > 30 && pixel(hit + 1, 50) < pixel(hit, 50)
          : pixel(hit, 50) < 8,
        mode,
      );
      assert.ok(pixel(hit - 1, 32) < 32 && pixel(hit + 5, 32) < 32, mode);
      assert.ok(
        shake ? pixel(hit, 32) > 160 : pixel(hit, 32) < 90,
        `${mode}: center pixel ${pixel(hit, 32)}`,
      );
    }
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
