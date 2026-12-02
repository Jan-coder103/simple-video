import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { performance } from "node:perf_hooks";
import { run, probe, exportProject } from "../server/media";
import { Store } from "../server/storage";
import {
  createProject,
  newClip,
  TICKS,
  split,
  removeClips,
  validate,
} from "../src/core";
const root = await fs.mkdtemp(path.join(os.tmpdir(), "simplevideo-benchmark-"));
const times: Record<string, number> = {};
async function measure<T>(name: string, fn: () => Promise<T>) {
  const start = performance.now();
  const result = await fn();
  times[name] = Math.round(performance.now() - start);
  return result;
}
try {
  await fs.mkdir(path.join(root, "media"));
  const seed = path.join(root, "seed.mp4"),
    long = path.join(root, "long.mp4");
  await measure("generate1080pSeedMs", () =>
    run("ffmpeg", [
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=s=1920x1080:r=30:d=1",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-crf",
      "30",
      seed,
    ]),
  );
  await measure("mux50MinutesMs", () =>
    run("ffmpeg", [
      "-v",
      "error",
      "-y",
      "-stream_loop",
      "2999",
      "-i",
      seed,
      "-c",
      "copy",
      long,
    ]),
  );
  const metadata = await measure("probe50MinutesMs", () => probe(long));
  await measure("copy50MinutesMs", () =>
    fs.copyFile(long, path.join(root, "media/long.mp4")),
  );
  let p = createProject("1080p benchmark", 1920, 1080);
  p.assets = [
    { ...metadata, id: "long", name: "long.mp4", path: "media/long.mp4" },
  ];
  const c = newClip(p.assets[0]);
  p.tracks[0].push(c);
  p = split(p, 2998 * TICKS);
  p = removeClips(p, [p.tracks[0][0].id]);
  p.tracks[0][0].start = 0;
  const store = new Store(root);
  await measure("saveRetainedMs", () => store.save(p));
  p = await measure("reopenRetainedMs", () => store.read());
  await measure("exportFinalTwoSecondsAv1Ms", () =>
    exportProject(p, root, path.join(root, "retained.webm")),
  );
  const output = await probe(path.join(root, "retained.webm"));
  let reference = createProject(
    "20 clips, four tracks, five minutes",
    1920,
    1080,
  );
  reference.assets = p.assets;
  for (let i = 0; i < 20; i++) {
    const clip = newClip(p.assets[0]);
    clip.start = Math.floor(i / 4) * 60 * TICKS;
    clip.sourceIn = i * 60 * TICKS;
    clip.sourceOut = clip.sourceIn + 60 * TICKS;
    reference.tracks[i % 4].push(clip);
  }
  validate(reference);
  await measure("saveReferenceMs", () =>
    store.save({ ...reference, revision: p.revision + 1 }),
  );
  await measure("reopenReferenceMs", () => store.read());
  console.log(
    JSON.stringify(
      {
        date: new Date().toISOString(),
        platform: os.platform(),
        cpu: os.cpus()[0].model,
        logicalCores: os.cpus().length,
        ramGiB: Math.round(os.totalmem() / 1024 ** 3),
        node: process.version,
        source: {
          width: metadata.width,
          height: metadata.height,
          durationSeconds: metadata.duration / TICKS,
          bytes: (await fs.stat(long)).size,
        },
        output: {
          durationSeconds: output.duration / TICKS,
          bytes: (await fs.stat(path.join(root, "retained.webm"))).size,
        },
        reference: { clips: 20, tracks: 4, durationSeconds: 300 },
        times,
        limitations:
          "Synthetic repeating source; AV1 throughput covers a two-second single-track excerpt, not a complete five-minute four-track encode.",
      },
      null,
      2,
    ),
  );
} finally {
  await fs.rm(root, { recursive: true, force: true });
}
