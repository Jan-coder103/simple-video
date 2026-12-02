import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createProject, newClip, TICKS } from "../src/core";
import { previewPlan } from "../src/preview-plan";
import { Previews, type PreviewWork } from "../server/previews";
import { proxyChunk } from "../server/derived";
import { run, runBytes } from "../server/media";
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
const work = (start: number): PreviewWork => ({
  assetId: "source",
  start,
  file: "source",
  cache: "cache",
});
test("preview plans prioritize trimmed footage and upcoming chunks, deduplicate and stay bounded", () => {
  const p = createProject("Plan", 640, 360);
  for (let i = 0; i < 30; i++)
    p.assets.push({
      id: `video${i}`,
      name: "Video",
      path: `media/${i}.webm`,
      kind: "video",
      duration: 300 * TICKS,
      width: 640,
      height: 360,
      audio: true,
    });
  const c = newClip(p.assets[20]);
  c.sourceIn = 125 * TICKS;
  c.sourceOut = 200 * TICKS;
  p.tracks[0].push(c);
  const upcoming = newClip(p.assets[21]);
  upcoming.start = 76 * TICKS;
  p.tracks[0].push(upcoming);
  const plan = previewPlan(p, 70 * TICKS);
  assert.deepEqual(plan.slice(0, 3), [
    { assetId: "video20", start: 180 },
    { assetId: "video21", start: 0 },
    { assetId: "video0", start: 0 },
  ]);
  assert.equal(plan.length, 12);
  assert.equal(
    new Set(plan.map((r) => `${r.assetId}:${r.start}`)).size,
    plan.length,
  );
  assert.deepEqual(previewPlan(p, 0)[0], { assetId: "video20", start: 120 });
});
test("background queue serializes, reprioritizes seeks, yields to exports and cancels cleanly", async () => {
  let busy = false,
    running = 0,
    maximum = 0;
  const started: number[] = [];
  const releases = new Map<number, () => void>();
  const queue = new Previews(
    () => busy,
    async (_file, _cache, start, signal) => {
      started.push(start);
      maximum = Math.max(maximum, ++running);
      try {
        await new Promise<void>((resolve, reject) => {
          releases.set(start, resolve);
          signal!.addEventListener("abort", () => reject(Error("canceled")), {
            once: true,
          });
        });
        return "ready";
      } finally {
        running--;
      }
    },
  );
  try {
    queue.plan("p", [work(0), work(30)]);
    assert.deepEqual(started, [0]);
    queue.plan("p", [work(60), work(0)]);
    await flush();
    assert.deepEqual(started, [0, 60]);
    releases.get(60)!();
    await flush();
    assert.equal(queue.plan("p", [work(60), work(0)])[0].status, "ready");
    assert.equal(started.at(-1), 0);
    busy = true;
    queue.plan("p", [work(60), work(0)]);
    await flush();
    assert.equal(running, 0);
    busy = false;
    queue.plan("p", [work(60), work(0)]);
    await queue.cancel("p");
    assert.equal(running, 0);
    assert.equal(maximum, 1);
  } finally {
    await queue.shutdown();
  }
});
test("failed background work does not retry endlessly and can be retried after cancellation", async () => {
  let attempts = 0;
  const queue = new Previews(
    () => false,
    async () => {
      attempts++;
      throw Error("damaged source");
    },
  );
  try {
    queue.plan("p", [work(0)]);
    await flush();
    assert.equal(queue.plan("p", [work(0)])[0].status, "failed");
    assert.equal(attempts, 1);
    await queue.cancel("p");
    queue.plan("p", [work(0)]);
    await flush();
    assert.equal(attempts, 2);
    queue.plan("p", [{ ...work(0), file: "replacement" }]);
    await flush();
    assert.equal(attempts, 3, "relink invalidates a failed result");
  } finally {
    await queue.shutdown();
  }
});
test("progressive proxies seek to the requested source section, retain sound and have frequent keyframes", async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "video-chunk-"));
  try {
    const source = path.join(folder, "source.webm"),
      cache = path.join(folder, "cache");
    await run("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=red:s=64x64:r=10:d=30",
      "-f",
      "lavfi",
      "-i",
      "color=blue:s=64x64:r=10:d=5",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=35",
      "-filter_complex",
      "[0:v][1:v]concat=n=2:v=1:a=0[v]",
      "-map",
      "[v]",
      "-map",
      "2:a",
      "-c:v",
      "libvpx-vp9",
      "-c:a",
      "libopus",
      source,
    ]);
    const original = await fs.readFile(source);
    const out = await proxyChunk(source, cache, 30);
    const metadata = JSON.parse(
      await run("ffprobe", [
        "-v",
        "error",
        "-show_streams",
        "-show_format",
        "-of",
        "json",
        out,
      ]),
    );
    assert.ok(Math.abs(Number(metadata.format.duration) - 5) < 0.15);
    assert.equal(
      metadata.streams.find((s: any) => s.codec_type === "audio").codec_name,
      "opus",
    );
    const pixels = await runBytes("ffmpeg", [
      "-v",
      "error",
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
    assert.ok(
      pixels[2] > 200 && pixels[0] < 30,
      "section must start with blue footage at source second 30",
    );
    const frames = JSON.parse(
      await run("ffprobe", [
        "-v",
        "error",
        "-select_streams",
        "v",
        "-show_frames",
        "-show_entries",
        "frame=key_frame,best_effort_timestamp_time",
        "-of",
        "json",
        out,
      ]),
    ).frames;
    const keys = frames
      .filter((f: any) => f.key_frame)
      .map((f: any) => Number(f.best_effort_timestamp_time));
    assert.ok(keys.length >= 9);
    assert.ok(
      keys.slice(1).every((time: number, i: number) => time - keys[i] <= 0.61),
    );
    assert.deepEqual(await fs.readFile(source), original);
    await fs.writeFile(out, "corrupt cache");
    assert.equal(await proxyChunk(source, cache, 30), out);
    assert.ok((await fs.stat(out)).size > 100);
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(proxyChunk(source, cache, 0, controller.signal));
    assert.ok(
      !(await fs.readdir(cache)).some((name) => name.includes("partial")),
    );
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
});
