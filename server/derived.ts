import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { run, runFfmpeg } from "./media";
const pending = new Map<string, Promise<unknown>>();
export async function waveform(file: string, cache: string) {
  const target = path.join(cache, "waveform.json");
  let task = pending.get(target) as Promise<number[]> | undefined;
  if (!task) {
    task = (async () => {
      try {
        return JSON.parse(await fs.readFile(target, "utf8")) as number[];
      } catch {}
      const seconds = Number(
        await run("ffprobe", [
          "-v",
          "error",
          "-show_entries",
          "format=duration",
          "-of",
          "default=noprint_wrappers=1:nokey=1",
          file,
        ]),
      );
      const stride = Math.max(
        1,
        Math.ceil((Math.min(3600, seconds) * 16000) / 4000),
      );
      const result: number[] = await new Promise((resolve, reject) => {
        const child = spawn(
          "ffmpeg",
          [
            "-v",
            "error",
            "-protocol_whitelist",
            "file,pipe",
            "-i",
            file,
            "-vn",
            "-ac",
            "1",
            "-ar",
            "16000",
            "-t",
            "3600",
            "-f",
            "s16le",
            "-",
          ],
          { stdio: ["ignore", "pipe", "pipe"] },
        );
        let carry: Buffer = Buffer.alloc(0),
          count = 0,
          peak = 0,
          err = "";
        const bins: number[] = [];
        child.stdout.on("data", (chunk: Buffer) => {
          const bytes = carry.length ? Buffer.concat([carry, chunk]) : chunk;
          const length = bytes.length - (bytes.length % 2);
          for (let i = 0; i < length; i += 2) {
            peak = Math.max(peak, Math.abs(bytes.readInt16LE(i)) / 32768);
            if (++count >= stride) {
              if (bins.length < 4000) bins.push(peak);
              else bins[3999] = Math.max(bins[3999], peak);
              count = 0;
              peak = 0;
            }
          }
          carry = bytes.subarray(length);
        });
        child.stderr.on("data", (d) => (err = (err + d).slice(-4000)));
        child.on("error", reject);
        child.on("close", (code) => {
          if (code !== 0) {
            reject(Error(err));
            return;
          }
          if (count && bins.length < 4000) bins.push(peak);
          resolve(bins);
        });
      });
      await fs.mkdir(cache, { recursive: true });
      await fs.writeFile(target, JSON.stringify(result));
      return result;
    })();
    pending.set(target, task);
    task.finally(() => pending.delete(target)).catch(() => {});
  }
  return task;
}
export async function proxy(file: string, cache: string, signal?: AbortSignal) {
  const target = path.join(cache, "preview.webm");
  try {
    await fs.access(target);
    return target;
  } catch {}
  if (pending.has(target)) return pending.get(target) as Promise<string>;
  const task = (async () => {
    await fs.mkdir(cache, { recursive: true });
    const temp = path.join(cache, "preview.partial.webm");
    try {
      await runFfmpeg(
        [
          "-y",
          "-protocol_whitelist",
          "file,pipe",
          "-i",
          file,
          "-map",
          "0:v:0",
          "-map",
          "0:a:0?",
          "-vf",
          "scale='min(640,iw)':-2",
          "-c:v",
          "libvpx",
          "-deadline",
          "realtime",
          "-cpu-used",
          "8",
          "-b:v",
          "900k",
          "-c:a",
          "libopus",
          "-progress",
          "pipe:1",
          temp,
        ],
        { signal },
      );
      await fs.rename(temp, target);
      return target;
    } finally {
      await fs.rm(temp, { force: true });
    }
  })();
  pending.set(target, task);
  task.finally(() => pending.delete(target)).catch(() => {});
  return task;
}

/** Each independently playable section is published only after a successful encode. */
export async function proxyChunk(
  file: string,
  cache: string,
  start: number,
  signal?: AbortSignal,
) {
  const target = path.join(cache, `preview-v2-${start}.webm`);
  try {
    // A canceled encode never publishes this path; reject empty or damaged caches.
    const info = await run("ffprobe", [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=nw=1:nk=1",
      target,
    ]);
    if (Number(info) > 0) return target;
  } catch {}
  const key = target;
  if (pending.has(key)) return pending.get(key) as Promise<string>;
  const task = (async () => {
    await fs.mkdir(cache, { recursive: true });
    const temp = path.join(cache, `preview-v2-${start}.partial.webm`);
    try {
      await runFfmpeg(
        [
          "-y",
          "-threads",
          "2",
          "-protocol_whitelist",
          "file,pipe",
          "-ss",
          String(start),
          "-i",
          file,
          "-t",
          "30",
          "-map",
          "0:v:0",
          "-map",
          "0:a:0?",
          "-vf",
          "scale='min(640,iw)':-2",
          "-c:v",
          "libvpx",
          "-threads",
          "2",
          "-deadline",
          "realtime",
          "-cpu-used",
          "8",
          "-b:v",
          "900k",
          "-g",
          "30",
          "-force_key_frames",
          "expr:gte(t,n_forced*0.5)",
          "-c:a",
          "libopus",
          temp,
        ],
        { signal },
      );
      if (signal?.aborted) throw Error("Preview canceled");
      await fs.rename(temp, target);
      return target;
    } finally {
      await fs.rm(temp, { force: true });
    }
  })();
  pending.set(key, task);
  task.finally(() => pending.delete(key)).catch(() => {});
  return task;
}
