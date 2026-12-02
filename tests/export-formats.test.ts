import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { targets, targetById } from "../server/formats";
import { exportProject, run, runBytes, probe } from "../server/media";
import { Jobs } from "../server/jobs";
import { createProject, newClip, TICKS } from "../src/core";
import { neutralColor } from "../src/color";

test("all project export formats retain composition, color, 30 fps and audio", async () => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "video-export-formats-"),
  );
  try {
    await fs.mkdir(path.join(root, "media"));
    const source = path.join(root, "media/source.webm");
    await run("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=blue:s=64x64:r=25:d=1",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=1",
      "-c:v",
      "libvpx-vp9",
      "-c:a",
      "libopus",
      source,
    ]);
    const p = createProject("Formats", 64, 64);
    p.assets.push({
      ...(await probe(source)),
      id: "source",
      name: "Source",
      path: "media/source.webm",
    });
    const c = newClip(p.assets[0]);
    c.color = { ...neutralColor, saturation: 0 };
    c.transform.scale = 0.5;
    p.tracks[0].push(c);
    for (const format of targets) {
      const output = path.join(root, `${format.id}.${format.ext}`);
      await exportProject(p, root, output, {
        format: format.id,
        quality: "higher",
      });
      const metadata = JSON.parse(
        await run("ffprobe", [
          "-v",
          "error",
          "-show_streams",
          "-show_format",
          "-of",
          "json",
          output,
        ]),
      );
      const video = metadata.streams.find((s: any) => s.codec_type === "video");
      assert.equal(
        video.codec_name,
        format.encoder === "libaom-av1"
          ? "av1"
          : format.encoder === "libx264"
            ? "h264"
            : "vp9",
      );
      assert.equal(video.width, 64);
      assert.equal(video.height, 64);
      assert.equal(video.avg_frame_rate, "30/1");
      assert.equal(
        metadata.streams.find((s: any) => s.codec_type === "audio").codec_name,
        format.audio === "aac" ? "aac" : "opus",
      );
      assert.ok(Math.abs(Number(metadata.format.duration) - 1) < 0.2);
      const pixels = await runBytes("ffmpeg", [
        "-v",
        "error",
        "-i",
        output,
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
        Math.abs(pixels[center] - pixels[center + 2]) < 5,
        `${format.id}: correction must be gray`,
      );
      assert.ok(
        pixels[0] < 10,
        `${format.id}: scale must leave a black border`,
      );
      const audio = await runBytes("ffmpeg", [
        "-v",
        "error",
        "-i",
        output,
        "-map",
        "0:a:0",
        "-ac",
        "1",
        "-f",
        "s16le",
        "-",
      ]);
      assert.ok(
        audio.some((v) => v > 20),
        `${format.id}: audio must be retained`,
      );
    }
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
test("export format validation preserves default and rejects unknown targets or mismatched extensions", () => {
  assert.equal(targetById().id, "av1-webm");
  assert.throws(() => targetById("unknown"), /Unsupported/);
  assert.throws(
    () =>
      new Jobs().start(
        createProject("Bad", 64, 64),
        "/tmp",
        "/tmp",
        "bad.webm",
        "balanced",
        false,
        "h264-mp4",
      ),
    /ending in .mp4/,
  );
});
test("canceling MP4 project export preserves existing output and removes its temporary file", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "video-cancel-mp4-"));
  try {
    await fs.mkdir(path.join(root, "media"));
    await run("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=red:s=64x64",
      "-frames:v",
      "1",
      path.join(root, "media/still.png"),
    ]);
    const p = createProject("Cancel", 1280, 720);
    p.assets.push({
      id: "image",
      name: "Image",
      path: "media/still.png",
      kind: "image",
      duration: 0,
      width: 64,
      height: 64,
      audio: false,
    });
    const c = newClip(p.assets[0]);
    c.imageDuration = 300 * TICKS;
    p.tracks[0].push(c);
    await fs.writeFile(path.join(root, "existing.mp4"), "previous output");
    const jobs = new Jobs(),
      job = jobs.start(
        p,
        root,
        root,
        "existing.mp4",
        "higher",
        true,
        "h264-mp4",
      );
    jobs.cancel(job.id, p.id);
    for (let i = 0; i < 100 && job.status === "running"; i++)
      await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(job.status, "canceled");
    assert.equal(await fs.readFile(job.path, "utf8"), "previous output");
    assert.ok(
      !(await fs.readdir(root)).some(
        (name) => name.startsWith(".") && name.endsWith(".mp4"),
      ),
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
