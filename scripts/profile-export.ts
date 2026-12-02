import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, statSync, readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { runFfmpeg } from "../server/media";
import os from "node:os";
import path from "node:path";

// A paired two-second sample isolates the cost of each pipeline stage.
const dir = mkdtempSync(path.join(os.tmpdir(), "export-profile-"));
function ffmpeg(args: string[]) {
  const start = performance.now();
  execFileSync("ffmpeg", ["-v", "error", "-y", ...args], { cwd: dir });
  return Math.round(performance.now() - start);
}
try {
  ffmpeg([
    "-f",
    "lavfi",
    "-i",
    "testsrc2=s=1920x1080:r=30:d=2",
    "-c:v",
    "libx264",
    "-preset",
    "ultrafast",
    "source.mp4",
  ]);
  const decodeMs = ffmpeg(["-i", "source.mp4", "-f", "null", "-"]);
  const composition = [
    "-i",
    "source.mp4",
    "-filter_complex_threads",
    "1",
    "-filter_complex",
    "color=c=black:s=1920x1080:r=30:d=2,format=rgba[b];[0:v]format=rgba,setsar=1[v];[b][v]overlay=format=rgb,format=yuv420p[out]",
    "-map",
    "[out]",
  ];
  const decodeAndComposeMs = ffmpeg([...composition, "-f", "null", "-"]);
  ffmpeg([...composition, "reference.y4m"]);
  function encoderArgs(speed: number, crf: number) {
    return [
      "-i",
      path.join(dir, "reference.y4m"),
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:sample_rate=48000:duration=2",
      "-c:a",
      "libopus",
      "-b:a",
      "128k",
      "-c:v",
      "libaom-av1",
      "-cpu-used",
      String(speed),
      "-crf",
      String(crf),
      "-b:v",
      "0",
    ];
  }
  function encode(speed: number, crf: number) {
    const file = "speed" + speed + ".webm";
    const ms = ffmpeg([...encoderArgs(speed, crf), file]);
    const probe = JSON.parse(
      execFileSync(
        "ffprobe",
        [
          "-v",
          "error",
          "-count_frames",
          "-show_entries",
          "stream=codec_type,nb_read_frames,avg_frame_rate:format=duration",
          "-of",
          "json",
          file,
        ],
        { cwd: dir, encoding: "utf8" },
      ),
    );
    const video = probe.streams.find(
      (s: { codec_type: string }) => s.codec_type === "video",
    );
    assert.equal(video.nb_read_frames, "60");
    assert.equal(video.avg_frame_rate, "30/1");
    assert.ok(Math.abs(Number(probe.format.duration) - 2) < 1 / 30);
    const pcm = execFileSync(
      "ffmpeg",
      ["-v", "error", "-i", file, "-map", "0:a", "-f", "s16le", "-"],
      { cwd: dir },
    );
    let sum = 0;
    for (let i = 0; i < pcm.length; i += 2)
      sum += (pcm.readInt16LE(i) / 32768) ** 2;
    const rms = Math.sqrt(sum / (pcm.length / 2));
    assert.ok(Math.abs(rms - 0.125 / Math.sqrt(2)) < 0.003);
    ffmpeg([
      "-i",
      file,
      "-i",
      "reference.y4m",
      "-lavfi",
      "ssim=stats_file=scores.txt",
      "-f",
      "null",
      "-",
    ]);
    const scores = Array.from(
      readFileSync(path.join(dir, "scores.txt"), "utf8").matchAll(
        /All:([.0-9]+)/g,
      ),
      (match) => Number(match[1]),
    );
    return {
      speed,
      crf,
      rms,
      ms,
      bytes: statSync(path.join(dir, file)).size,
      meanFrameSSIM: scores.reduce((a, b) => a + b, 0) / scores.length,
      probe,
    };
  }
  const baseline = encode(8, 35);
  let candidate = encode(6, 35);
  for (
    let i = 0;
    i < 4 && Math.abs(candidate.bytes / baseline.bytes - 1) > 0.05;
    i++
  ) {
    const crf = candidate.crf + (candidate.bytes > baseline.bytes ? 1 : -1);
    const next = encode(6, crf);
    if (
      Math.abs(next.bytes - baseline.bytes) >=
      Math.abs(candidate.bytes - baseline.bytes)
    )
      break;
    candidate = next;
  }
  for (const { speed, crf } of [baseline, candidate]) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 250);
    try {
      await assert.rejects(
        runFfmpeg(
          ["-y", ...encoderArgs(speed, crf), path.join(dir, "canceled.webm")],
          { signal: controller.signal },
        ),
        /Export canceled/,
      );
    } finally {
      clearTimeout(timer);
    }
  }
  console.log(
    JSON.stringify(
      { decodeMs, decodeAndComposeMs, baseline, candidate },
      null,
      2,
    ),
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
