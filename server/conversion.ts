import { targets, encodingArgs } from "./formats";
export { targets } from "./formats";
import { promises as fs, createWriteStream } from "node:fs";
import path from "node:path";
import os from "node:os";
import { randomUUID } from "node:crypto";
import { pipeline } from "node:stream/promises";
import type { Readable } from "node:stream";
import { run, runFfmpeg } from "./media";
export const inputExtensions = [
  ".mp4",
  ".m4v",
  ".mov",
  ".mkv",
  ".webm",
  ".avi",
  ".mpeg",
  ".mpg",
  ".wmv",
  ".flv",
  ".mts",
  ".m2ts",
  ".ts",
  ".3gp",
  ".ogv",
];
export type VideoInput = {
  id: string;
  name: string;
  duration: number;
  width: number;
  height: number;
  codec: string;
  audio: boolean;
};
export type ConversionJob = {
  id: string;
  status: "running" | "completed" | "failed" | "canceled";
  progress: number;
  elapsed: number;
  remaining: number | null;
  path: string;
  error?: string;
};
export class Conversions {
  private root: string | null = null;
  private rootReady: Promise<string> | null = null;
  private thumbnails = new Map<string, Promise<string>>();
  private sources = new Map<string, { info: VideoInput; file: string }>();
  private jobs = new Map<
    string,
    { job: ConversionJob; controller: AbortController; input: string }
  >();
  constructor(
    private encoders: string,
    private externalBusy: () => boolean = () => false,
  ) {}
  busy() {
    return [...this.jobs.values()].some((j) => j.job.status === "running");
  }
  formats() {
    return targets.filter(
      (t) =>
        this.encoders.includes(t.encoder) && this.encoders.includes(t.audio),
    );
  }
  async upload(stream: Readable, name: string) {
    const ext = path.extname(name).toLowerCase();
    if (!inputExtensions.includes(ext))
      throw Error(
        "Choose a common video file, such as MP4, MOV, MKV, WebM or AVI.",
      );
    if (!this.rootReady)
      this.rootReady = fs.mkdtemp(
        path.join(os.tmpdir(), "simplevideo-convert-"),
      );
    this.root = await this.rootReady;
    const id = randomUUID(),
      file = path.join(this.root, id + ext);
    try {
      await pipeline(stream, createWriteStream(file, { flags: "wx" }));
      const p = JSON.parse(
        await run("ffprobe", [
          "-v",
          "error",
          "-protocol_whitelist",
          "file,pipe",
          "-show_streams",
          "-show_format",
          "-of",
          "json",
          file,
        ]),
      );
      const v = p.streams.find(
        (s: any) => s.codec_type === "video" && !s.disposition?.attached_pic,
      );
      const duration = Number(p.format.duration);
      if (
        !v ||
        !Number.isFinite(duration) ||
        duration <= 0 ||
        !v.width ||
        !v.height
      )
        throw Error(
          "No complete video stream was found. Choose a playable video file.",
        );
      const rotate =
        Math.abs(
          Number(
            v.side_data_list?.find((s: any) => s.rotation !== undefined)
              ?.rotation ||
              v.tags?.rotate ||
              0,
          ),
        ) %
          180 ===
        90;
      const info: VideoInput = {
        id,
        name: path.basename(name),
        duration,
        width: rotate ? v.height : v.width,
        height: rotate ? v.width : v.height,
        codec: v.codec_name,
        audio: p.streams.some((s: any) => s.codec_type === "audio"),
      };
      this.sources.set(id, { info, file });
      return info;
    } catch (e) {
      await fs.rm(file, { force: true });
      throw e;
    }
  }
  source(id: string) {
    const s = this.sources.get(id);
    if (!s) throw Error("Source no longer available. Select the video again.");
    return s;
  }
  async thumbnail(id: string) {
    const source = this.source(id);
    let pending = this.thumbnails.get(id);
    if (!pending) {
      pending = (async () => {
        const target = source.file + ".jpg";
        await run("ffmpeg", [
          "-v",
          "error",
          "-y",
          "-protocol_whitelist",
          "file,pipe",
          "-i",
          source.file,
          "-frames:v",
          "1",
          "-vf",
          "scale=640:360:force_original_aspect_ratio=decrease",
          target,
        ]);
        return target;
      })();
      this.thumbnails.set(id, pending);
      pending.catch(() => this.thumbnails.delete(id));
    }
    return pending;
  }
  async release(id: string) {
    if (
      [...this.jobs.values()].some(
        (j) => j.input === id && j.job.status === "running",
      )
    )
      throw Error("Cancel conversion before removing its source");
    const source = this.sources.get(id);
    if (source) {
      await this.thumbnails.get(id)?.catch(() => {});
      await fs.rm(source.file + ".jpg", { force: true });
      this.thumbnails.delete(id);
      await fs.rm(source.file, { force: true });
      this.sources.delete(id);
    }
  }
  async start(
    input: string,
    format: string,
    folder: string,
    name: string,
    quality: string,
    overwrite: boolean,
  ) {
    const source = this.source(input),
      target = this.formats().find((t) => t.id === format);
    if (!target)
      throw Error("The selected encoder is unavailable in this FFmpeg build.");
    if ([...this.jobs.values()].some((j) => j.job.status === "running"))
      throw Error("A video conversion is already running");
    if (
      !name ||
      name.length > 180 ||
      /[\\/\x00-\x1f]/.test(name) ||
      name.startsWith(".") ||
      path.extname(name).toLowerCase() !== "." + target.ext
    )
      throw Error("Choose a filename ending in ." + target.ext);
    folder = await fs.realpath(folder);
    await fs.access(folder, 2);
    const output = path.join(folder, name);
    try {
      await fs.access(output);
      if (!overwrite) throw Error("Output exists");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
    if (this.busy() || this.externalBusy())
      throw Error("A video conversion or editor export is already running");
    const id = randomUUID(),
      temp = path.join(folder, `.${id}.${target.ext}`),
      controller = new AbortController(),
      job: ConversionJob = {
        id,
        status: "running",
        progress: 0,
        elapsed: 0,
        remaining: null,
        path: output,
      };
    this.jobs.set(id, { job, controller, input });
    const started = performance.now();
    const args = [
      "-y",
      "-protocol_whitelist",
      "file,pipe",
      "-i",
      source.file,
      "-map",
      "0:v:0",
      "-map",
      "0:a?",
      "-map_metadata",
      "-1",
      "-vf",
      "pad=ceil(iw/2)*2:ceil(ih/2)*2",
      "-pix_fmt",
      "yuv420p",
    ];
    args.push(...encodingArgs(target, quality));
    args.push("-fps_mode", "vfr", "-progress", "pipe:1", "-nostats", temp);
    void (async () => {
      try {
        await runFfmpeg(args, {
          signal: controller.signal,
          onProgress: (seconds) => {
            job.progress = Math.min(0.999, seconds / source.info.duration);
            job.elapsed = (performance.now() - started) / 1000;
            job.remaining =
              job.progress > 0.02
                ? (job.elapsed * (1 - job.progress)) / job.progress
                : null;
          },
        });
        if (controller.signal.aborted) throw Error("Conversion canceled");
        if (overwrite) await fs.rename(temp, output);
        else await fs.link(temp, output);
        job.progress = 1;
        job.status = "completed";
      } catch (e) {
        job.status = controller.signal.aborted ? "canceled" : "failed";
        job.error = (e as Error).message;
      } finally {
        job.elapsed = (performance.now() - started) / 1000;
        await fs.rm(temp, { force: true }).catch(() => {});
      }
    })();
    return job;
  }
  get(id: string) {
    const item = this.jobs.get(id);
    if (!item) throw Error("Conversion not found");
    return item.job;
  }
  cancel(id: string) {
    const job = this.get(id);
    if (job.status === "running") this.jobs.get(id)!.controller.abort();
    return job;
  }
  async shutdown() {
    for (const item of this.jobs.values()) item.controller.abort();
    for (
      let i = 0;
      i < 40 && [...this.jobs.values()].some((j) => j.job.status === "running");
      i++
    )
      await new Promise((r) => setTimeout(r, 50));
    if (this.root) await fs.rm(this.root, { recursive: true, force: true });
  }
}
