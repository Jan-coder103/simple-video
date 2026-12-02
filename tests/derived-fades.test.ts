import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { run, runBytes, exportProject } from "../server/media";
import { proxy, waveform } from "../server/derived";
import { createProject, newClip, validate, TICKS } from "../src/core";
import { fadeLevel } from "../src/fades";
test("fade envelope is bounded and independent for video and audio", () => {
  const c = {
    start: 0,
    videoFadeIn: TICKS,
    videoFadeOut: TICKS,
    audioFadeIn: TICKS / 2,
    audioFadeOut: 0,
  };
  assert.equal(fadeLevel(c, 3 * TICKS, 0, "video"), 0);
  assert.equal(fadeLevel(c, 3 * TICKS, TICKS / 2, "video"), 0.5);
  assert.equal(fadeLevel(c, 3 * TICKS, TICKS / 2, "audio"), 1);
  assert.equal(fadeLevel(c, 3 * TICKS, 3 * TICKS, "video"), 0);
});
test("cached proxies, waveform analysis and exported video/audio fades use real media", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "video-derived-"));
  try {
    await fs.mkdir(path.join(root, "media"));
    const file = path.join(root, "media/source.webm");
    await run("ffmpeg", [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=white:s=128x96:r=30:d=2",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=2",
      "-c:v",
      "libvpx",
      "-c:a",
      "libopus",
      file,
    ]);
    const cache = path.join(root, "cache");
    const derived = await proxy(file, cache);
    const stat = await fs.stat(derived);
    assert.equal(await proxy(file, cache), derived);
    assert.equal((await fs.stat(derived)).mtimeMs, stat.mtimeMs);
    const wave = await waveform(file, cache);
    assert.ok(wave.length > 0 && wave.length <= 4000);
    assert.ok(Math.max(...wave) > 0.01);
    const p = createProject("Fade", 128, 96);
    p.assets = [
      {
        id: "source",
        name: "source.webm",
        path: "media/source.webm",
        kind: "video",
        duration: 2 * TICKS,
        width: 128,
        height: 96,
        audio: true,
      },
    ];
    const c = newClip(p.assets[0]);
    c.videoFadeIn = TICKS;
    c.audioFadeIn = TICKS;
    c.videoFadeOut = TICKS / 2;
    p.tracks[0].push(c);
    validate(p);
    const invalid = structuredClone(p);
    invalid.tracks[0][0].audioFadeIn = 3 * TICKS;
    assert.throws(() => validate(invalid));
    const out = path.join(root, "fade.webm");
    await exportProject(p, root, out);
    async function pixel(t: string) {
      const data = await runBytes("ffmpeg", [
        "-v",
        "error",
        "-ss",
        t,
        "-i",
        out,
        "-frames:v",
        "1",
        "-pix_fmt",
        "rgb24",
        "-f",
        "rawvideo",
        "-",
      ]);
      return data[(48 * 128 + 64) * 3];
    }
    assert.ok((await pixel("0.1")) < 70);
    assert.ok((await pixel("1.2")) > 200);
    const pcm = await runBytes("ffmpeg", [
      "-v",
      "error",
      "-i",
      out,
      "-map",
      "0:a",
      "-ac",
      "1",
      "-ar",
      "48000",
      "-f",
      "f32le",
      "-",
    ]);
    const rms = (start: number) => {
      let sum = 0;
      for (let i = start * 48000; i < (start + 0.1) * 48000; i++)
        sum += pcm.readFloatLE(Math.floor(i) * 4) ** 2;
      return Math.sqrt(sum / 4800);
    };
    assert.ok(rms(0.1) < rms(1.1) / 3);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
