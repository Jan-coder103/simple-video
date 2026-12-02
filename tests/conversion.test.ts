import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs, createReadStream } from "node:fs";
import { Readable } from "node:stream";
import os from "node:os";
import path from "node:path";
import { Conversions, targets } from "../server/conversion";
import { run } from "../server/media";
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function finish(job: { status: string }) {
  for (let i = 0; i < 300 && job.status === "running"; i++) await pause(30);
}
test("standalone MP4 converts to all six video targets with correct codecs, size, frame rate and audio", async () => {
  const root = await fs.mkdtemp(
      path.join(os.tmpdir(), "video-conversion-test-"),
    ),
    service = new Conversions(
      await run("ffmpeg", ["-hide_banner", "-encoders"]),
    );
  try {
    const input = path.join(root, "input.mp4");
    await run("ffmpeg", [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=red:s=64x32:r=25:d=0.4",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=0.4",
      "-c:v",
      "libx264",
      "-c:a",
      "aac",
      input,
    ]);
    const source = await service.upload(createReadStream(input), "input.mp4");
    assert.equal(source.codec, "h264");
    assert.equal(source.audio, true);
    const thumbnail = await service.thumbnail(source.id);
    assert.ok((await fs.stat(thumbnail)).size > 0);
    assert.equal(service.formats().length, 6);
    for (const target of targets) {
      const output = "converted-" + target.id + "." + target.ext,
        job = await service.start(
          source.id,
          target.id,
          root,
          output,
          "balanced",
          false,
        );
      await finish(job);
      assert.equal(job.status, "completed", job.error);
      const data = JSON.parse(
        await run("ffprobe", [
          "-v",
          "error",
          "-show_streams",
          "-show_format",
          "-of",
          "json",
          path.join(root, output),
        ]),
      );
      const v = data.streams.find((s: any) => s.codec_type === "video"),
        a = data.streams.find((s: any) => s.codec_type === "audio");
      assert.equal(
        v.codec_name,
        target.id.startsWith("av1")
          ? "av1"
          : target.id.startsWith("h264")
            ? "h264"
            : "vp9",
      );
      assert.equal(v.width, 64);
      assert.equal(v.height, 32);
      assert.equal(v.avg_frame_rate, "25/1");
      assert.equal(a.codec_name, target.audio === "aac" ? "aac" : "opus");
      assert.ok(Math.abs(Number(data.format.duration) - 0.4) < 0.15);
      await run("ffmpeg", [
        "-v",
        "error",
        "-i",
        path.join(root, output),
        "-f",
        "null",
        "-",
      ]);
    }
    await service.release(source.id);
    assert.throws(() => service.source(source.id), /no longer/);
    await assert.rejects(fs.access(thumbnail));
  } finally {
    await service.shutdown();
    await fs.rm(root, { recursive: true, force: true });
  }
});
test("AVI MPEG-4 input works independently of editor codecs; invalid and image inputs fail clearly", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "video-avi-test-")),
    service = new Conversions(
      await run("ffmpeg", ["-hide_banner", "-encoders"]),
    );
  try {
    const avi = path.join(root, "old.avi");
    await run("ffmpeg", [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=blue:s=64x32:r=25:d=0.4",
      "-c:v",
      "mpeg4",
      avi,
    ]);
    const source = await service.upload(createReadStream(avi), "old.avi");
    assert.equal(source.codec, "mpeg4");
    assert.equal(source.audio, false);
    const job = await service.start(
      source.id,
      "av1-webm",
      root,
      "converted.webm",
      "smaller",
      false,
    );
    await finish(job);
    assert.equal(job.status, "completed", job.error);
    await assert.rejects(
      service.upload(Readable.from(Buffer.from("not video")), "bad.mp4"),
    );
    await assert.rejects(
      service.upload(Readable.from(Buffer.from("image")), "image.png"),
      /common video/,
    );
    await assert.rejects(
      service.start(
        source.id,
        "av1-webm",
        root,
        "../escape.webm",
        "balanced",
        false,
      ),
      /filename/,
    );
    await assert.rejects(
      service.start(
        source.id,
        "unavailable",
        root,
        "out.webm",
        "balanced",
        false,
      ),
      /encoder/,
    );
    await assert.rejects(
      service.start(
        source.id,
        "av1-webm",
        root,
        "converted.webm",
        "balanced",
        false,
      ),
      /Output exists/,
    );
  } finally {
    await service.shutdown();
    await fs.rm(root, { recursive: true, force: true });
  }
});
test("canceling conversion preserves an existing output and removes partial output", async () => {
  const root = await fs.mkdtemp(
      path.join(os.tmpdir(), "video-convert-cancel-"),
    ),
    service = new Conversions(
      await run("ffmpeg", ["-hide_banner", "-encoders"]),
    );
  try {
    const input = path.join(root, "input.mp4");
    await run("ffmpeg", [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=red:s=1280x720:r=30:d=3",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      input,
    ]);
    const source = await service.upload(createReadStream(input), "input.mp4");
    await fs.writeFile(path.join(root, "existing.webm"), "previous output");
    const job = await service.start(
      source.id,
      "av1-webm",
      root,
      "existing.webm",
      "higher",
      true,
    );
    service.cancel(job.id);
    await finish(job);
    assert.equal(job.status, "canceled");
    assert.equal(
      await fs.readFile(path.join(root, "existing.webm"), "utf8"),
      "previous output",
    );
    assert.equal(
      (await fs.readdir(root)).filter(
        (f) => f.startsWith(".") && f.endsWith(".webm"),
      ).length,
      0,
    );
  } finally {
    await service.shutdown();
    await fs.rm(root, { recursive: true, force: true });
  }
});
