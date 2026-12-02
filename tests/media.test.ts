import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { probe, run, runBytes, exportProject } from "../server/media.js";
import { createProject, newClip, arrange, TICKS } from "../src/core.js";
test("real AVIF import and stacked AV1/Opus encode with gap, crop and speed", async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "video-media-"));
  try {
    await fs.mkdir(path.join(folder, "media"));
    await run("ffmpeg", [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=red:s=64x64",
      "-frames:v",
      "1",
      path.join(folder, "media/red.avif"),
    ]);
    await run("ffmpeg", [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=blue:s=64x64:r=30:d=1",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=1",
      "-c:v",
      "libvpx-vp9",
      "-c:a",
      "libopus",
      path.join(folder, "media/blue.webm"),
    ]);
    const a = {
        ...(await probe(path.join(folder, "media/red.avif"))),
        id: "red",
        name: "red.avif",
        path: "media/red.avif",
      },
      b = {
        ...(await probe(path.join(folder, "media/blue.webm"))),
        id: "blue",
        name: "blue.webm",
        path: "media/blue.webm",
      };
    let p = createProject("Media", 64, 64);
    p.assets = [a, b];
    const c = newClip(a);
    c.imageDuration = TICKS;
    p = arrange(p, c, 0, 0);
    const top = newClip(b);
    top.speed = 2;
    top.start = TICKS / 4;
    top.crop = { x: 0, y: 0, w: 0.5, h: 1 };
    top.transform.scale = 0.5;
    p.tracks[1].push(top);
    await exportProject(p, folder, path.join(folder, "out.webm"));
    const result = JSON.parse(
      await run("ffprobe", [
        "-v",
        "error",
        "-show_streams",
        "-show_format",
        "-of",
        "json",
        path.join(folder, "out.webm"),
      ]),
    );
    assert.equal(
      result.streams.find((s: any) => s.codec_type === "video").codec_name,
      "av1",
    );
    assert.equal(
      result.streams.find((s: any) => s.codec_type === "audio").codec_name,
      "opus",
    );
    assert.ok(Math.abs(Number(result.format.duration) - 1) < 0.15);
    const pixels = await runBytes("ffmpeg", [
      "-v",
      "error",
      "-ss",
      "0.5",
      "-i",
      path.join(folder, "out.webm"),
      "-frames:v",
      "1",
      "-pix_fmt",
      "rgb24",
      "-f",
      "rawvideo",
      "-",
    ]);
    const center = (32 * 64 + 32) * 3;
    assert.ok(
      pixels[center + 2] > 200 && pixels[center] < 50,
      "top layer must be blue at center",
    );
    assert.ok(
      pixels[0] > 200 && pixels[2] < 50,
      "lower red layer must remain visible outside scaled overlay",
    );
    await run("ffmpeg", [
      "-v",
      "error",
      "-i",
      path.join(folder, "out.webm"),
      "-f",
      "null",
      "-",
    ]);
    await assert.rejects(probe(path.join(folder, "bad.txt")));
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
});
test("50-minute synthetic source can be probed and its final second reused", async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "video-long-"));
  try {
    await fs.mkdir(path.join(folder, "media"));
    const source = path.join(folder, "media/long.mp4");
    await run("ffmpeg", [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=green:s=32x32:r=1:d=3000",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      source,
    ]);
    const a = {
      ...(await probe(source)),
      id: "long",
      name: "long.mp4",
      path: "media/long.mp4",
    };
    assert.ok(a.duration >= 3000 * TICKS);
    let p = createProject("Long source", 32, 32);
    p.assets = [a];
    const c = newClip(a);
    c.sourceIn = 2999 * TICKS;
    c.sourceOut = 3000 * TICKS;
    p = arrange(p, c, 0, 0);
    await exportProject(p, folder, path.join(folder, "last-second.webm"));
    const out = await probe(path.join(folder, "last-second.webm"));
    assert.ok(Math.abs(out.duration / TICKS - 1) < 0.15);
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
});

test("all speed presets retain audible audio with matching pitch and synchronized starts", async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "video-speed-audio-"));
  try {
    await fs.mkdir(path.join(folder, "media"));
    const source = path.join(folder, "media/tone.webm");
    await run("ffmpeg", [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=white:s=32x32:r=30:d=0.5",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:sample_rate=44100:duration=0.5",
      "-c:v",
      "libvpx-vp9",
      "-c:a",
      "libopus",
      source,
    ]);
    const asset = {
      ...(await probe(source)),
      id: "tone",
      name: "tone.webm",
      path: "media/tone.webm",
    };
    for (const speed of [0.25, 0.5, 1, 1.5, 2]) {
      const p = createProject("Speed audio", 32, 32);
      p.assets = [asset];
      const c = newClip(asset);
      c.start = 0.2 * TICKS;
      c.sourceIn = 0.05 * TICKS;
      c.sourceOut = 0.45 * TICKS;
      c.speed = speed;
      p.tracks[0].push(c);
      const out = path.join(folder, "speed-" + speed + ".webm");
      await exportProject(p, folder, out);
      const bytes = await runBytes("ffmpeg", [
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
      const audio = Array.from({ length: bytes.length / 4 }, (_, i) =>
        bytes.readFloatLE(i * 4),
      );
      const silence = audio.slice(0, Math.floor(0.1 * 48000));
      assert.ok(Math.max(...silence.map(Math.abs)) < 0.003);
      const from = Math.round((0.2 + 0.1 / speed) * 48000),
        to = Math.round((0.2 + 0.3 / speed) * 48000),
        segment = audio.slice(from, to);
      const rms = Math.sqrt(
        segment.reduce((s, n) => s + n * n, 0) / segment.length,
      );
      assert.ok(rms > 0.01, `${speed}× audio must remain audible`);
      let crossings = 0;
      for (let i = 1; i < segment.length; i++)
        if (segment[i - 1] < 0 && segment[i] >= 0) crossings++;
      const frequency = (crossings * 48000) / segment.length;
      assert.ok(
        Math.abs(frequency - 440 * speed) < 20,
        `${speed}× frequency ${frequency} must track ordinary pitch changes`,
      );
      const info = await probe(out);
      assert.ok(Math.abs(info.duration / TICKS - (0.2 + 0.4 / speed)) < 0.08);
    }
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
});
test("music extends output, keeps visual gaps black and mixes mismatched source rates conservatively", async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "video-music-"));
  try {
    await fs.mkdir(path.join(folder, "media"));
    await run("ffmpeg", [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=330:sample_rate=44100:duration=1",
      path.join(folder, "media/music.wav"),
    ]);
    const a = {
      ...(await probe(path.join(folder, "media/music.wav"))),
      id: "music",
      name: "music.wav",
      path: "media/music.wav",
    };
    const p = createProject("Music only", 32, 32);
    p.assets = [a];
    p.music = {
      assetId: a.id,
      start: 0.2 * TICKS,
      sourceIn: 0,
      sourceOut: 0.8 * TICKS,
      volume: 2,
      muted: false,
    };
    const out = path.join(folder, "music.webm");
    await exportProject(p, folder, out);
    const info = await probe(out);
    assert.ok(Math.abs(info.duration / TICKS - 1) < 0.08);
    const pixels = await runBytes("ffmpeg", [
      "-v",
      "error",
      "-ss",
      "0.5",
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
    assert.ok(pixels.every((v) => v < 8));
    const bytes = await runBytes("ffmpeg", [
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
    let peak = 0;
    for (let i = 0; i < bytes.length; i += 4)
      peak = Math.max(peak, Math.abs(bytes.readFloatLE(i)));
    assert.ok(peak > 0.05 && peak <= 1);
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
});
