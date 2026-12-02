import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { proxy, waveform } from "../server/derived";
import { run, runBytes, exportProject } from "../server/media";
import {
  createProject,
  newClip,
  updateClip,
  History,
  TICKS,
  validate,
  type Asset,
} from "../src/core";
import { Store } from "../server/storage";
async function sandbox(action: (root: string) => Promise<void>) {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "simplevideo-regression-"),
  );
  try {
    await action(root);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}
async function video(file: string, size = "128x96", audio = false) {
  await run("ffmpeg", [
    "-v",
    "error",
    "-y",
    "-f",
    "lavfi",
    "-i",
    `color=blue:s=${size}:r=25:d=2`,
    ...(audio ? ["-f", "lavfi", "-i", "sine=frequency=440:duration=2"] : []),
    "-c:v",
    "libvpx",
    "-deadline",
    "realtime",
    ...(audio ? ["-c:a", "libopus"] : []),
    file,
  ]);
}
async function metadata(file: string) {
  return JSON.parse(
    await run("ffprobe", [
      "-v",
      "error",
      "-show_streams",
      "-show_format",
      "-of",
      "json",
      file,
    ]),
  );
}
const asset: Asset = {
  id: "source",
  name: "source.webm",
  path: "media/source.webm",
  kind: "video",
  duration: 2 * TICKS,
  width: 128,
  height: 96,
  audio: true,
};
test("proxy downsizes landscape video to 640 pixels, preserves frame rate, duration and original bytes", () =>
  sandbox(async (root) => {
    const file = path.join(root, "source.webm");
    await video(file, "1280x720");
    const original = await fs.readFile(file),
      out = await proxy(file, path.join(root, "cache")),
      info = await metadata(out);
    assert.equal(info.streams[0].width, 640);
    assert.equal(info.streams[0].height, 360);
    assert.equal(info.streams[0].avg_frame_rate, "25/1");
    assert.ok(Math.abs(Number(info.format.duration) - 2) < 0.08);
    assert.deepEqual(await fs.readFile(file), original);
  }));
test("portrait proxy preserves aspect ratio without upscaling and retains audio", () =>
  sandbox(async (root) => {
    const file = path.join(root, "portrait.webm");
    await video(file, "96x160", true);
    const out = await proxy(file, path.join(root, "cache")),
      info = await metadata(out),
      v = info.streams.find((s: any) => s.codec_type === "video");
    assert.equal(v.width, 96);
    assert.equal(v.height, 160);
    assert.equal(
      info.streams.find((s: any) => s.codec_type === "audio").codec_name,
      "opus",
    );
  }));
test("cancelled in-progress proxy removes its partial output and can be retried", () =>
  sandbox(async (root) => {
    const file = path.join(root, "source.mp4"),
      cache = path.join(root, "cache");
    await run("ffmpeg", [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=s=1280x720:r=30:d=4",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      file,
    ]);
    const controller = new AbortController();
    const result = proxy(file, cache, controller.signal).then(
      (value) => ({ ok: true as const, value }),
      (error) => ({ ok: false as const, error }),
    );
    let partial = false;
    for (let i = 0; i < 200; i++) {
      try {
        await fs.access(path.join(cache, "preview.partial.webm"));
        partial = true;
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 5));
      }
    }
    controller.abort();
    const outcome = await result;
    assert.ok(partial, "encoder must have started writing before cancellation");
    assert.equal(outcome.ok, false);
    if (!outcome.ok) assert.match(outcome.error.message, /canceled/);
    assert.deepEqual(await fs.readdir(cache), []);
    assert.ok((await fs.stat(await proxy(file, cache))).size > 0);
  }));
test("simultaneous proxy requests share a completed cache without conflicting temporary files", () =>
  sandbox(async (root) => {
    const file = path.join(root, "source.webm"),
      cache = path.join(root, "cache");
    await video(file);
    const outputs = await Promise.all(
      Array.from({ length: 5 }, () => proxy(file, cache)),
    );
    assert.equal(new Set(outputs).size, 1);
    assert.deepEqual(await fs.readdir(cache), ["preview.webm"]);
    await run("ffmpeg", ["-v", "error", "-i", outputs[0], "-f", "null", "-"]);
  }));
test("failed proxy generation clears pending work so a repaired source can retry", () =>
  sandbox(async (root) => {
    const file = path.join(root, "source.webm"),
      cache = path.join(root, "cache");
    await fs.writeFile(file, "damaged video");
    await assert.rejects(proxy(file, cache));
    assert.deepEqual(await fs.readdir(cache), []);
    await video(file);
    assert.ok((await fs.stat(await proxy(file, cache))).size > 0);
  }));
test("waveform detects sustained 440 Hz audio throughout, rather than just its initial transient", () =>
  sandbox(async (root) => {
    const file = path.join(root, "tone.wav");
    await run("ffmpeg", [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=2",
      file,
    ]);
    const bins = await waveform(file, path.join(root, "cache"));
    assert.ok(bins.length > 100 && bins.length <= 4000);
    const middle = bins.slice(
      Math.floor(bins.length * 0.2),
      Math.floor(bins.length * 0.8),
    );
    assert.ok(middle.every((v) => Number.isFinite(v) && v > 0.05 && v <= 1));
  }));
test("waveform silence remains zero and invalid cached JSON is rebuilt", () =>
  sandbox(async (root) => {
    const file = path.join(root, "silent.wav"),
      cache = path.join(root, "cache");
    await run("ffmpeg", [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "anullsrc=r=48000:cl=mono",
      "-t",
      "1",
      file,
    ]);
    await fs.mkdir(cache);
    await fs.writeFile(path.join(cache, "waveform.json"), "{interrupted write");
    const bins = await waveform(file, cache);
    assert.ok(bins.length > 0);
    assert.ok(bins.every((v) => v === 0));
    assert.deepEqual(
      JSON.parse(await fs.readFile(path.join(cache, "waveform.json"), "utf8")),
      bins,
    );
  }));
test("failed waveform analysis is retryable and concurrent successful requests agree", () =>
  sandbox(async (root) => {
    const file = path.join(root, "audio.wav"),
      cache = path.join(root, "cache");
    await fs.writeFile(file, "broken");
    await assert.rejects(waveform(file, cache));
    await run("ffmpeg", [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=1000:sample_rate=44100:duration=1",
      file,
    ]);
    const [a, b] = await Promise.all([
      waveform(file, cache),
      waveform(file, cache),
    ]);
    assert.deepEqual(a, b);
    assert.ok(Math.max(...a) > 0.05);
  }));
test("fade changes undo, redo, save and reopen without changing mute or volume; invalid ramps fail", () =>
  sandbox(async (root) => {
    const p = createProject("Fade history", 128, 96);
    p.assets = [asset];
    const c = newClip(asset);
    c.volume = 1.7;
    c.muted = true;
    p.tracks[0].push(c);
    const h = new History(p);
    h.commit(
      updateClip(p, c.id, { videoFadeIn: TICKS / 2, audioFadeOut: TICKS / 4 }),
    );
    h.undo();
    assert.equal(h.project.tracks[0][0].videoFadeIn, undefined);
    h.redo();
    const store = new Store(root);
    await store.save(h.project);
    const disk = await store.read();
    assert.equal(disk.tracks[0][0].audioFadeOut, TICKS / 4);
    assert.equal(disk.tracks[0][0].volume, 1.7);
    assert.equal(disk.tracks[0][0].muted, true);
    for (const value of [-1, NaN, Infinity, 0.5, 3 * TICKS])
      assert.throws(() => updateClip(p, c.id, { audioFadeIn: value }));
    const old = structuredClone(p);
    delete old.tracks[0][0].audioFadeIn;
    validate(old);
  }));
test("exported visual fade reveals lower layers while music fades remain audible and synchronized", () =>
  sandbox(async (root) => {
    await fs.mkdir(path.join(root, "media"));
    await video(path.join(root, "media/source.webm"));
    await run("ffmpeg", [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=red:s=128x96",
      "-frames:v",
      "1",
      path.join(root, "media/red.png"),
    ]);
    await run("ffmpeg", [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=330:duration=2",
      path.join(root, "media/music.wav"),
    ]);
    const p = createProject("Layer fade", 128, 96);
    p.assets = [
      { ...asset, audio: false },
      {
        ...asset,
        id: "red",
        name: "red.png",
        path: "media/red.png",
        kind: "image",
        duration: 0,
        audio: false,
      },
      {
        ...asset,
        id: "music",
        name: "music.wav",
        path: "media/music.wav",
        kind: "audio",
        width: 0,
        height: 0,
      },
    ];
    const bottom = newClip(p.assets[1]);
    bottom.imageDuration = 2 * TICKS;
    p.tracks[0].push(bottom);
    const top = newClip(p.assets[0]);
    top.videoFadeIn = TICKS;
    top.videoFadeOut = TICKS;
    p.tracks[1].push(top);
    p.music = {
      assetId: "music",
      start: 0,
      sourceIn: 0,
      sourceOut: 2 * TICKS,
      volume: 1,
      muted: false,
      audioFadeIn: TICKS,
      audioFadeOut: TICKS / 2,
    };
    const out = path.join(root, "out.webm");
    await exportProject(p, root, out);
    const frame = await runBytes("ffmpeg", [
      "-v",
      "error",
      "-ss",
      "0.1",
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
    const center = (48 * 128 + 64) * 3;
    assert.ok(
      frame[center] > 170 && frame[center + 2] < 80,
      "red lower layer must show through fading blue",
    );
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
    const rms = (t: number) => {
      let sum = 0;
      for (
        let i = Math.round(t * 48000);
        i < Math.round((t + 0.08) * 48000);
        i++
      )
        sum += pcm.readFloatLE(i * 4) ** 2;
      return Math.sqrt(sum / (0.08 * 48000));
    };
    assert.ok(rms(0.1) < rms(1.1) / 3);
    assert.ok(rms(1.8) < rms(1.1) * 0.7);
    const info = await metadata(out);
    assert.ok(Math.abs(Number(info.format.duration) - 2) < 0.08);
  }));
