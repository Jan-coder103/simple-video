import { promises as fs } from "node:fs";
import os from "node:os";
import { captionPages } from "../src/captions";
import { captionsAss } from "./caption-render";
import { targetById, encodingArgs } from "./formats";
import { colorFilter } from "../src/color";
import { PHOTO_OUTRO_COLOR, photoCrop } from "../src/photo-outro";
import { geometry } from "../src/composition";
import { spawn } from "node:child_process";
import {
  TICKS,
  type Asset,
  type Clip,
  type Music,
  type Project,
  duration,
  projectDuration,
} from "../src/core.js";
import path from "node:path";
import { mixGain } from "../src/audio.js";
import { FLASH, shakeGeometry } from "../src/music-impacts";
export function runBytes(command: string, args: string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    const chunks: Buffer[] = [];
    let err = "";
    child.stdout.on("data", (d) => chunks.push(d));
    child.stderr.on("data", (d) => {
      err = (err + d).slice(-12000);
    });
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0 ? resolve(Buffer.concat(chunks)) : reject(Error(err)),
    );
  });
}
export async function run(command: string, args: string[]): Promise<string> {
  return (await runBytes(command, args)).toString();
}
export async function probe(
  file: string,
): Promise<Omit<Asset, "id" | "name" | "path">> {
  const p = JSON.parse(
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
  const image = /\.(png|jpe?g|avif)$/i.test(file);
  const v = p.streams.find(
    (s: any) =>
      s.codec_type === "video" && (image || !s.disposition?.attached_pic),
  );
  const audio = p.streams.some((s: any) => s.codec_type === "audio");
  if (!image && !/\.(mp4|webm|mkv|mp3|wav|ogg|m4a)$/i.test(file))
    throw Error("Unsupported file type");
  if (!v && !audio) throw Error("No playable media found");
  if (
    image &&
    (!v ||
      !["png", "mjpeg", "av1"].includes(v.codec_name) ||
      Number(v.nb_frames) > 1 ||
      p.format.tags?.major_brand === "avis")
  )
    throw Error(
      "Choose a still AVIF, JPEG or PNG; animated images are not supported",
    );
  if (!image && v && !["h264", "av1", "vp8", "vp9"].includes(v.codec_name))
    throw Error(
      "Unsupported video codec. Use AV1, H.264, VP8 or VP9 in MP4 or WebM.",
    );
  const rotation = Number(
    v?.side_data_list?.find((s: any) => s.rotation !== undefined)?.rotation ||
      v?.tags?.rotate ||
      0,
  );
  const rotated = Math.abs(rotation) % 180 === 90;
  const ticks = image ? 0 : Math.round(Number(p.format.duration) * TICKS);
  if (!image && (!Number.isFinite(ticks) || ticks <= 0))
    throw Error(
      "Cannot determine this media file duration. Try a complete MP4, WebM or audio file.",
    );
  return {
    kind: image ? "image" : v ? "video" : "audio",
    duration: ticks,
    width: (rotated ? v?.height : v?.width) || 0,
    height: (rotated ? v?.width : v?.height) || 0,
    audio,
  };
}
export function clipAudioFilter(input: number, c: Clip, out: string) {
  const end = duration(c) / TICKS;
  const fades =
    (c.audioFadeIn ? `,afade=t=in:st=0:d=${c.audioFadeIn / TICKS}` : "") +
    (c.audioFadeOut
      ? `,afade=t=out:st=${end - c.audioFadeOut / TICKS}:d=${c.audioFadeOut / TICKS}`
      : "");
  return `[${input}:a]atrim=start=0:duration=${(c.sourceOut - c.sourceIn) / TICKS},asetpts=PTS-STARTPTS,aresample=48000,asetrate=48000*${c.speed},aresample=48000,volume=${c.volume}${fades},adelay=${Math.round((c.start * 1000) / TICKS)}:all=1[${out}]`;
}

export function musicAudioFilter(input: number, m: Music, out: string) {
  const end = (m.sourceOut - m.sourceIn) / TICKS;
  const fades =
    (m.audioFadeIn ? `,afade=t=in:st=0:d=${m.audioFadeIn / TICKS}` : "") +
    (m.audioFadeOut
      ? `,afade=t=out:st=${end - m.audioFadeOut / TICKS}:d=${m.audioFadeOut / TICKS}`
      : "");
  return `[${input}:a]atrim=duration=${end},asetpts=PTS-STARTPTS,aresample=48000,volume=${m.volume}${fades},adelay=${Math.round((m.start * 1000) / TICKS)}:all=1[${out}]`;
}
export async function exportProject(
  p: Project,
  folder: string,
  target: string,
  options: {
    signal?: AbortSignal;
    quality?: string;
    format?: string;
    onProgress?: (seconds: number) => void;
  } = {},
) {
  const output = targetById(options.format);
  const args = ["-y"];
  const filters: string[] = [];
  const total = projectDuration(p) / TICKS;
  if (!total) throw Error("Add clips before exporting");
  filters.push(
    `color=c=black:s=${p.width}x${p.height}:r=30:d=${total},format=rgba[base]`,
  );
  let base = "base",
    i = 0;
  const sounds: string[] = [];
  for (const track of p.tracks)
    for (const c of track) {
      const a = p.assets.find((a) => a.id === c.assetId)!;

      if (a.kind !== "image" && c.sourceIn)
        args.push("-ss", String(c.sourceIn / TICKS));
      args.push("-i", path.resolve(folder, a.path));
      const start = c.start / TICKS,
        end = (c.start + duration(c)) / TICKS;
      const g = geometry(p, c, a);
      const visualFades =
        (c.videoFadeIn
          ? `,fade=t=in:st=${start}:d=${c.videoFadeIn / TICKS}:alpha=1`
          : "") +
        (c.videoFadeOut
          ? `,fade=t=out:st=${end - c.videoFadeOut / TICKS}:d=${c.videoFadeOut / TICKS}:alpha=1`
          : "");
      // AVIF can use a one-second time base; reset it before repeating stills.
      // Otherwise frame timestamps round down and overlays disappear early.
      const frameTicks = TICKS / 30;
      const frameAlignedStill =
        a.kind === "image" &&
        c.start % frameTicks === 0 &&
        (c.start + duration(c)) % frameTicks === 0;
      // Use frame numbers rather than floating-point timestamps at still cuts.
      const enable = frameAlignedStill
        ? `gte(round(t*30),${c.start / frameTicks})*lt(round(t*30),${(c.start + duration(c)) / frameTicks})`
        : `gte(t,${start})*lt(t,${end})`;
      const ptsOffset = a.kind === "image" ? String(c.start) : `${start}/TB`;
      filters.push(
        `[${i}:v]${a.kind === "image" ? "loop=loop=-1:size=1:start=0,settb=1/30000,setpts=N*1000," : ""}trim=start=0:duration=${(duration(c) * c.speed) / TICKS},setpts=(PTS-STARTPTS)/${c.speed}+${ptsOffset},format=rgba,crop=${g.sw}:${g.sh}:${g.sx}:${g.sy}:exact=1,scale=${g.w}:${g.h},setsar=1${colorFilter(c.color)}${visualFades}[v${i}]`,
      );
      filters.push(
        `[${base}][v${i}]overlay=x=${g.x}:y=${g.y}:format=rgb:enable='${enable}':eof_action=pass[b${i}]`,
      );
      base = `b${i}`;
      if (a.audio && !c.muted) {
        filters.push(clipAudioFilter(i, c, "a" + i));
        sounds.push(`[a${i}]`);
      }
      i++;
    }
  const effects = p.impactEffects;
  if (
    effects &&
    p.music?.assetId === effects.musicId &&
    p.music.start === 0 &&
    p.music.sourceIn === 0
  ) {
    const end = Math.min(total, p.music.sourceOut / TICKS) * 30;
    const frames = effects.frames.filter((frame) => frame < end);
    const at = (offset: number) =>
      frames
        .filter((frame) => frame + offset < end)
        .map((frame) => `eq(round(t*30),${frame + offset})`)
        .join("+") || "0";
    if (effects.shake && frames.length) {
      const g = shakeGeometry(p.width, p.height);
      const enabled = frames
        .map(
          (frame) =>
            `between(round(t*30),${frame},${Math.min(Math.ceil(end) - 1, frame + g.offsets.length - 1)})`,
        )
        .join("+");
      const axis = (i: number) =>
        g.offsets
          .map((pair, offset) => `(${at(offset)})*(${pair[i]})`)
          .join("+");
      filters.push(
        `[${base}]split[impactBase][impactSource]`,
        `[impactSource]scale=${g.width}:${g.height}:flags=bilinear[impactZoom]`,
        `[impactBase][impactZoom]overlay=x='${axis(0)}':y='${axis(1)}':eval=frame:enable='${enabled}':format=rgb[impactShake]`,
      );
      base = "impactShake";
    }
    if (effects.flash && frames.length) {
      const flash = FLASH.map(
        (alpha, offset) =>
          `drawbox=x=0:y=0:w=iw:h=ih:c=white@${alpha}:t=fill:enable='${at(offset)}'`,
      ).join(",");
      filters.push(`[${base}]${flash}[impactFlash]`);
      base = "impactFlash";
    }
  }
  if (p.music && !p.music.muted) {
    const m = p.music,
      a = p.assets.find((a) => a.id === m.assetId)!;
    if (m.loop) args.push("-stream_loop", "-1");
    args.push(
      "-ss",
      String(m.sourceIn / TICKS),
      "-i",
      path.resolve(folder, a.path),
    );
    filters.push(musicAudioFilter(i, m, "amusic"));
    sounds.push("[amusic]");
    i++;
  }

  const outro = p.photoOutro;
  const outroEnd = Math.min(outro?.endFrame ?? 0, Math.ceil(total * 30));
  if (outro && outro.startFrame < outroEnd) {
    const visible = (start: number) =>
      `gte(round(t*30),${start})*lt(round(t*30),${outroEnd})`;
    filters.push(
      `[${base}]drawbox=x=0:y=0:w=iw:h=ih:c=0x${PHOTO_OUTRO_COLOR.slice(1)}:t=fill:enable='${visible(outro.startFrame)}'[outrobase]`,
    );
    base = "outrobase";
    for (const tile of outro.tiles) {
      if (tile.showFrame >= outroEnd) break;
      const asset = p.assets.find((a) => a.id === tile.assetId)!;
      const crop = photoCrop(
        asset.width,
        asset.height,
        tile.width,
        tile.height,
      );
      args.push("-i", path.resolve(folder, asset.path));
      filters.push(
        `[${i}:v]format=rgba,crop=${crop.w}:${crop.h}:${crop.x}:${crop.y}:exact=1,scale=${tile.width}:${tile.height},setsar=1,loop=loop=-1:size=1:start=0,trim=end_frame=${outroEnd - tile.showFrame},settb=1/30000,setpts=N*1000+${tile.showFrame * 1000}[outroimg${i}]`,
        `[${base}][outroimg${i}]overlay=x=${tile.x}:y=${tile.y}:format=rgb:enable='${visible(tile.showFrame)}':eof_action=pass[outrotile${i}]`,
      );
      base = `outrotile${i++}`;
    }
  }
  if (sounds.length)
    filters.push(
      `${sounds.join("")}amix=inputs=${sounds.length}:normalize=0,volume=${mixGain(p)}[audio]`,
    );
  else
    filters.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${total}[audio]`);
  let captionDir: string | undefined;
  try {
    if (
      p.captions &&
      captionPages(p.captions, p.width, p.height, total * 1000).length
    ) {
      captionDir = await fs.mkdtemp(path.join(os.tmpdir(), "simplevideo-ass-"));
      await fs.writeFile(
        path.join(captionDir, "captions.ass"),
        captionsAss(p.captions, p.width, p.height, total * 1000),
      );
      filters.push(`[${base}]ass=filename=captions.ass[captioned]`);
      base = "captioned";
    }
    args.push(
      "-filter_complex_threads",
      "1",
      "-filter_complex",
      filters.join(";"),
      "-map",
      `[${base}]`,
      "-map",
      "[audio]",
      "-t",
      String(total),
      "-pix_fmt",
      "yuv420p",
      ...encodingArgs(output, options.quality, true),
      "-r",
      "30",
      "-progress",
      "pipe:1",
      "-nostats",
      path.resolve(target),
    );
    try {
      await runFfmpeg(args, { ...options, cwd: captionDir });
    } catch (error) {
      if (
        captionDir &&
        /No such filter: ['"]?ass|Filter not found/i.test(
          (error as Error).message,
        )
      )
        throw Error(
          "Subtitle export needs an FFmpeg build with the libass (ass) filter.",
        );
      throw error;
    }
  } finally {
    if (captionDir)
      await fs.rm(captionDir, { recursive: true, force: true }).catch(() => {});
  }
}
export async function runFfmpeg(
  args: string[],
  options: {
    signal?: AbortSignal;
    onProgress?: (seconds: number) => void;
    cwd?: string;
  } = {},
) {
  await new Promise<void>((resolve, reject) => {
    const child = spawn("ffmpeg", args, {
      cwd: options.cwd,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let err = "",
      pending = "";
    const abort = () => {
      child.kill("SIGTERM");
      setTimeout(() => {
        if (child.exitCode === null) child.kill("SIGKILL");
      }, 1500).unref();
    };
    if (options.signal?.aborted) abort();
    options.signal?.addEventListener("abort", abort, { once: true });
    child.stdout.on("data", (d) => {
      pending += d;
      const lines = pending.split("\n");
      pending = lines.pop()!;
      for (const line of lines) {
        const m = /^out_time_us=(\d+)/.exec(line);
        if (m) options.onProgress?.(Number(m[1]) / 1e6);
      }
    });
    child.stderr.on("data", (d) => (err = (err + d).slice(-12000)));
    child.on("error", reject);
    child.on("close", (code) => {
      options.signal?.removeEventListener("abort", abort);
      if (options.signal?.aborted) reject(Error("Export canceled"));
      else if (code === 0) resolve();
      else reject(Error(err));
    });
  });
}
