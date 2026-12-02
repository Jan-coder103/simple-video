import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  analyzeBeatFile,
  detectBeats,
  sampleRate,
} from "../server/beat-analysis";
import { exportProject, probe, run, runBytes } from "../server/media";
import { Store } from "../server/storage";
import { createProject, projectDuration, TICKS, validate } from "../src/core";
import { buildSlideshow } from "../src/slideshow";
import { slideshowFrames, type BeatGrid } from "../src/slideshow-beats";

function clickTrack(period: number, phase: number) {
  return Float32Array.from({ length: 10 * sampleRate }, (_, i) => {
    const t = i / sampleRate - phase;
    const relative = t % period;
    return t >= 0 && relative < 0.045
      ? 0.8 * Math.exp(-relative * 95) * Math.sin(2 * Math.PI * 920 * relative)
      : 0;
  });
}

test("finds tempo and offset, not just a grid starting at zero", () => {
  for (const [period, phase] of [
    [0.5, 0.23],
    [0.63, 0.37],
    [0.39, 0.18],
  ]) {
    const grid = detectBeats(clickTrack(period, phase));
    assert.ok(
      grid.beats.length >= Math.floor((10 - phase) / period) - 1,
      JSON.stringify(grid),
    );
    for (const [i, beat] of grid.beats.entries())
      assert.ok(Math.abs(beat.time - (phase + i * period)) < 0.025);
  }
  assert.deepEqual(detectBeats(new Float32Array(2 * sampleRate)).beats, []);
  const drone = Float32Array.from(
    { length: 5 * sampleRate },
    (_, i) => 0.5 * Math.sin((i / sampleRate) * Math.PI * 880),
  );
  assert.deepEqual(detectBeats(drone).beats, []);
});

test("chooses frame-aligned cuts across loops and keeps exactly N images", () => {
  const count = 8;
  const grid: BeatGrid = {
    loopSeconds: 2.4,
    beats: [0.27, 0.77, 1.27, 1.77, 2.27].map((time, i) => ({
      time,
      strength: i % 2,
    })),
  };
  const expected = new Set<number>();
  for (let loop = 0; loop < 4; loop++)
    for (const beat of grid.beats)
      expected.add(Math.round((loop * grid.loopSeconds + beat.time) * 30));
  const cuts = slideshowFrames(count, 1, grid);
  assert.equal(cuts.length, count + 1);
  assert.equal(cuts[0], 0);
  assert.equal(cuts.at(-1), 240);
  assert.ok(cuts.slice(1, -1).every((f) => expected.has(f)));
  assert.ok(
    cuts.slice(1).every((f, i) => f - cuts[i] >= 15 && f - cuts[i] <= 49),
  );
  assert.deepEqual(
    slideshowFrames(count, 1, { ...grid, beats: [] }),
    Array.from({ length: count + 1 }, (_, i) => i * 30),
  );
  assert.deepEqual(slideshowFrames(1, 1, grid), [0, 30]);
  for (const seconds of [0.5, 1, 2, 3, 5]) {
    const long = slideshowFrames(100, seconds, grid);
    assert.equal(long.length, 101);
    assert.equal(long[100], 100 * seconds * 30);
    assert.ok(long.slice(1).every((f, i) => f > long[i]));
  }
});

test("real FFmpeg MP3 analysis, cache, save/reopen and rendered beat cut frames", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "beat-export-"));
  try {
    await fs.mkdir(path.join(root, "media"));
    const p = createProject("Beat export", 32, 32);
    for (const color of ["red", "lime", "blue"]) {
      const asset = {
        id: color,
        name: color + ".png",
        path: "media/" + color + ".png",
      };
      const target = path.join(root, asset.path);
      await run("ffmpeg", [
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        `color=${color}:s=32x32`,
        "-frames:v",
        "1",
        target,
      ]);
      p.assets.push({ ...asset, ...(await probe(target)) });
    }
    const music = { id: "song", name: "song.mp3", path: "media/song.mp3" };
    const source = path.join(root, music.path);
    await run("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "aevalsrc=if(gte(t\\,0.27)*lt(mod(t-0.27\\,0.5)\\,0.04)\\,0.8*sin(2*PI*920*t)\\,0):s=44100:d=2.4",
      "-c:a",
      "libmp3lame",
      source,
    ]);
    p.assets.push({ ...music, ...(await probe(source)) });
    const grid = await analyzeBeatFile(source, root);
    assert.ok(Math.abs(grid.loopSeconds - 2.4) < 0.01);
    assert.ok(grid.beats.length >= 4, JSON.stringify(grid));
    assert.deepEqual(await analyzeBeatFile(source, root), grid);
    p.slideshow = {
      seconds: 1,
      selected: ["red", "lime", "blue"],
      musicId: music.id,
      beatSync: true,
      beatGrid: grid,
    };
    const n = buildSlideshow(p),
      frameTicks = TICKS / 30;
    assert.ok(n.tracks[0][1].start !== TICKS);
    assert.equal(n.music!.sourceOut, projectDuration(n));
    const store = new Store(root);
    await store.save(n);
    const restored = await store.read();
    assert.deepEqual(restored.slideshow, n.slideshow);
    const out = path.join(root, "beat.mp4");
    delete restored.slideshow; // The normal-editor handoff leaves identical clips.
    await exportProject(validate(restored), root, out, { format: "h264-mp4" });
    const pixels = await runBytes("ffmpeg", [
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
    assert.equal(pixels.length / (32 * 32 * 3), 90);
    for (let i = 1; i < 3; i++) {
      const cut = n.tracks[0][i].start / frameTicks;
      assert.ok(pixels[(cut - 1) * 32 * 32 * 3 + i - 1] > 170);
      assert.ok(pixels[cut * 32 * 32 * 3 + i] > 170);
    }
    const audio = JSON.parse(
      await run("ffprobe", [
        "-v",
        "error",
        "-select_streams",
        "a:0",
        "-show_entries",
        "stream=duration",
        "-of",
        "json",
        out,
      ]),
    );
    assert.ok(Math.abs(Number(audio.streams[0].duration) - 3) < 0.04);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
