import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Jobs } from "../server/jobs";
import { run } from "../server/media";
import { createProject, newClip, TICKS } from "../src/core";
const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));
test("export job uses immutable snapshot, reports completion and cancels without replacing output", async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "video-jobs-"));
  try {
    await fs.mkdir(path.join(folder, "media"));
    await run("ffmpeg", [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=red:s=64x64",
      "-frames:v",
      "1",
      path.join(folder, "media/red.png"),
    ]);
    const p = createProject("Jobs", 64, 64);
    p.assets = [
      {
        id: "red",
        name: "red.png",
        path: "media/red.png",
        kind: "image",
        duration: 0,
        width: 64,
        height: 64,
        audio: false,
      },
    ];
    const c = newClip(p.assets[0]);
    c.imageDuration = TICKS;
    p.tracks[0].push(c);
    const jobs = new Jobs(),
      job = jobs.start(p, folder, folder, "done.webm", "smaller", false);
    p.tracks = [];
    for (let i = 0; i < 100 && job.status === "running"; i++) await delay(50);
    assert.equal(job.status, "completed");
    assert.equal(job.progress, 1);
    assert.ok((await fs.stat(job.path)).size > 0);
    assert.throws(() => jobs.get(job.id, "different"));
    p.tracks = [[{ ...c, imageDuration: 300 * TICKS }], [], [], []];
    p.width = 1280;
    p.height = 720;
    const cancel = jobs.start(p, folder, folder, "done.webm", "higher", true);
    const previous = await fs.readFile(job.path);
    assert.throws(
      () => jobs.start(p, folder, folder, "busy.webm", "balanced", false),
      /already/,
    );
    jobs.cancel(cancel.id, p.id);
    for (let i = 0; i < 100 && cancel.status === "running"; i++)
      await delay(50);
    assert.equal(cancel.status, "canceled");
    assert.deepEqual(await fs.readFile(job.path), previous);
    assert.equal(
      (await fs.readdir(folder)).filter((f) => /^\..*\.webm$/.test(f)).length,
      0,
    );
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
});
