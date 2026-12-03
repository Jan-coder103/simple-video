import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, promises as fs } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { promisify } from "node:util";
import {
  MAX_CAPTION_MS,
  MAX_CAPTION_WORDS,
  type CaptionSource,
  type CaptionWord,
} from "../src/captions";
import { projectDuration, TICKS, type Project } from "../src/core";
import { clipAudioFilter, musicAudioFilter, runFfmpeg } from "./media";

const exec = promisify(execFile);
const MODEL_SHA256 =
  "be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21";
const MODEL_SIZE = 77_691_713;
const MODEL_URL =
  "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.bin";
export const CAPTION_LANGUAGES = ["auto", "de", "en"] as const;
export type CaptionLanguage = (typeof CAPTION_LANGUAGES)[number];

const cachedModels = new Map<string, Promise<string>>();
async function fileMatches(file: string) {
  try {
    if ((await fs.stat(file)).size !== MODEL_SIZE) return false;
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(file)) hash.update(chunk);
    return hash.digest("hex") === MODEL_SHA256;
  } catch {
    return false;
  }
}
async function downloadModel(target: string, dir: string) {
  await fs.mkdir(dir, { recursive: true });
  const partial = join(dir, "tiny-" + randomUUID() + ".partial");
  try {
    const response = await fetch(MODEL_URL, {
      signal: AbortSignal.timeout(180_000),
    });
    if (!response.ok || !response.body) throw Error(`HTTP ${response.status}`);
    const file = await fs.open(partial, "wx", 0o600);
    const hash = createHash("sha256");
    let size = 0;
    try {
      const reader = response.body.getReader();
      while (true) {
        const { done, value: chunk } = await reader.read();
        if (done) break;
        size += chunk.length;
        if (size > MODEL_SIZE) throw Error("Unexpected model size");
        hash.update(chunk);
        await file.writeFile(chunk);
      }
    } finally {
      await file.close();
    }
    if (size !== MODEL_SIZE || hash.digest("hex") !== MODEL_SHA256)
      throw Error("Model checksum mismatch");
    await fs.rename(partial, target);
    return target;
  } finally {
    await fs.rm(partial, { force: true }).catch(() => {});
  }
}

async function tinyModel(signal: AbortSignal) {
  if (process.env.SIMPLEVIDEO_WHISPER_MODEL) {
    const file = resolve(process.env.SIMPLEVIDEO_WHISPER_MODEL);
    await fs.access(file).catch(() => {
      throw Error(
        "SIMPLEVIDEO_WHISPER_MODEL does not point to a readable model.",
      );
    });
    return file;
  }
  const dir = resolve(
    process.env.SIMPLEVIDEO_STATE_DIR || ".local-state",
    "models",
  );
  const target = join(dir, "ggml-tiny.bin");
  let task = cachedModels.get(target);
  if (!task) {
    task = (async () => {
      if (await fileMatches(target)) return target;
      try {
        return await downloadModel(target, dir);
      } catch {
        throw Error(
          "Could not download or verify Whisper tiny. Check your internet connection, or set SIMPLEVIDEO_WHISPER_MODEL to a local ggml-tiny.bin.",
        );
      }
    })().catch((error) => {
      cachedModels.delete(target);
      throw error;
    });
    cachedModels.set(target, task);
  }
  return new Promise<string>((resolve, reject) => {
    const stop = () => reject(signal.reason);
    if (signal.aborted) {
      stop();
      return;
    }
    signal.addEventListener("abort", stop, { once: true });
    task
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", stop));
  });
}

type WhisperToken = {
  text?: string;
  t_dtw?: number;
  offsets?: { from?: number; to?: number };
};
type WhisperSegment = {
  text?: string;
  offsets?: { from?: number; to?: number };
  tokens?: WhisperToken[];
};
const clean = (text: string) => text.replace(/[\x00-\x1f\x7f]/g, " ").trim();

export function whisperWords(
  raw: unknown,
  limit: number,
  minimum = 0,
): CaptionWord[] {
  const segments = (raw as { transcription?: WhisperSegment[] } | null)
    ?.transcription;
  if (!Array.isArray(segments))
    throw Error("Unexpected transcript from whisper-cli.");
  const output: CaptionWord[] = [];
  for (const segment of segments) {
    if (output.length >= MAX_CAPTION_WORDS) break;
    if (typeof segment?.text !== "string") continue;
    const line = clean(segment.text);
    if (!line || /^(?:\[[^\]]+\]|\([^)]*\)|[\s♪♫]+)$/u.test(line)) continue;
    const from = Math.max(minimum, Math.round(Number(segment.offsets?.from)));
    const to = Math.min(limit, Math.round(Number(segment.offsets?.to)));
    if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) continue;
    const groups: { text: string; at?: number; end?: number }[] = [];
    for (const token of Array.isArray(segment.tokens) ? segment.tokens : []) {
      if (typeof token?.text !== "string" || /^\[_.*_\]$/.test(token.text))
        continue;
      const at =
        typeof token.t_dtw === "number" && token.t_dtw >= 0
          ? token.t_dtw * 10
          : token.offsets?.from;
      for (const part of token.text.matchAll(/(\s*)(\S+)/gu)) {
        if (part[1] || !groups.length)
          groups.push({ text: part[2], at, end: token.offsets?.to });
        else {
          const g = groups.at(-1)!;
          g.text += part[2];
          if (typeof token.offsets?.to === "number")
            g.end = Math.max(g.end ?? 0, token.offsets.to);
        }
      }
    }
    const parts = line.split(/\s+/u);
    const useGroups = groups.map((g) => g.text).join(" ") === parts.join(" ");
    let previous = Math.max(from, output.at(-1)?.end ?? 0);
    for (const [i, text] of parts.entries()) {
      if (output.length >= MAX_CAPTION_WORDS || previous >= to) break;
      const word = useGroups ? groups[i] : undefined;
      const next = useGroups ? groups[i + 1] : undefined;
      const uniform = (j: number) =>
        from + Math.floor(((to - from) * j) / parts.length);
      const start = Math.min(
        to - 1,
        Math.max(
          previous,
          Math.round(Number.isFinite(word?.at) ? word!.at! : uniform(i)),
        ),
      );
      // DTW offsets can be closer to pronunciation than default token intervals.
      // End before the next word, while keeping obvious pauses blank.
      const following = Number.isFinite(next?.at)
        ? Math.round(next!.at!)
        : uniform(i + 1);
      const typicalHold = Math.min(
        500,
        Math.max(160, Array.from(text).length * 45),
      );
      const maxHold = Math.max(
        start + typicalHold,
        Number.isFinite(word?.end) ? Math.round(word!.end!) : 0,
      );
      const end = Math.min(
        to,
        Math.max(start + 1, Math.min(following, maxHold, start + 1250)),
      );
      const trimmed = text.slice(0, 96);
      if (trimmed) {
        output.push({ text: trimmed, start, end });
        previous = end;
      }
    }
  }
  return output;
}

export async function renderCaptionAudio(
  project: Project,
  target: string,
  source: CaptionSource,
  resolveAsset: (name: string) => Promise<string>,
  signal: AbortSignal,
) {
  const total = projectDuration(project) / TICKS;
  if (!total) throw Error("Add media before generating subtitles.");
  if (total * 1000 > MAX_CAPTION_MS)
    throw Error("Automatic subtitles support projects up to 30 minutes.");
  const args = ["-y", "-v", "error"];
  const filters: string[] = [];
  if (source === "music") {
    const m = project.music;
    const asset = project.assets.find((a) => a.id === m?.assetId && a.audio);
    if (m && asset && !m.muted && m.volume > 0) {
      args.push("-protocol_whitelist", "file,pipe");
      if (m.loop) args.push("-stream_loop", "-1");
      args.push(
        "-ss",
        String(m.sourceIn / TICKS),
        "-i",
        await resolveAsset(asset.path),
      );
      filters.push(musicAudioFilter(0, m, "s0"));
    }
  } else {
    for (const clip of project.tracks.flat()) {
      const asset = project.assets.find(
        (a) => a.id === clip.assetId && a.audio,
      );
      if (!asset || clip.muted || clip.volume === 0) continue;
      const i = filters.length;
      args.push(
        "-protocol_whitelist",
        "file,pipe",
        "-ss",
        String(clip.sourceIn / TICKS),
        "-i",
        await resolveAsset(asset.path),
      );
      filters.push(clipAudioFilter(i, clip, "s" + i));
    }
  }
  const count = filters.length;
  if (!count)
    throw Error(
      source === "music"
        ? "Choose an audible MP3 or music track with speech."
        : "Add at least one audible video clip with speech.",
    );
  filters.push(
    Array.from({ length: count }, (_, i) => `[s${i}]`).join("") +
      `amix=inputs=${count}:normalize=1,aresample=16000,apad,atrim=duration=${total}[speech]`,
  );
  args.push(
    "-filter_complex_threads",
    "1",
    "-filter_complex",
    filters.join(";"),
    "-map",
    "[speech]",
    "-ar",
    "16000",
    "-ac",
    "1",
    "-c:a",
    "pcm_s16le",
    target,
  );
  await runFfmpeg(args, { signal });
  return Math.min(MAX_CAPTION_MS, Math.round(total * 1000));
}

export async function transcribeProject(
  project: Project,
  source: CaptionSource,
  language: CaptionLanguage,
  resolveAsset: (name: string) => Promise<string>,
  signal: AbortSignal,
) {
  const temp = await fs.mkdtemp(join(tmpdir(), "simplevideo-speech-"));
  const configured = process.env.SIMPLEVIDEO_WHISPER_BIN;
  const cli =
    configured && basename(configured) !== configured
      ? resolve(configured)
      : configured || "whisper-cli";
  try {
    await exec(cli, ["--help"], {
      signal,
      timeout: 10_000,
      windowsHide: true,
    }).catch((error) => {
      if (signal.aborted) throw error;
      if (error.code === "ENOENT" || error.code === "EACCES")
        throw Error(
          "Install whisper.cpp 1.8.6+ and put whisper-cli on PATH, or set SIMPLEVIDEO_WHISPER_BIN. See the README.",
        );
      // Some builds exit nonzero after printing help.
    });
    const wav = join(temp, "speech.wav");
    const limit = await renderCaptionAudio(
      project,
      wav,
      source,
      resolveAsset,
      signal,
    );
    const model = await tinyModel(signal);
    const output = join(temp, "transcript");
    signal.throwIfAborted();
    try {
      await exec(
        cli,
        [
          "-m",
          model,
          "-f",
          wav,
          "-l",
          language,
          "-ojf",
          "-dtw",
          "tiny",
          "-nfa",
          "-ng",
          "-t",
          String(Math.min(4, availableParallelism())),
          "-of",
          output,
        ],
        {
          signal,
          timeout: 30 * 60 * 1000,
          maxBuffer: 8 * 1024 * 1024,
          windowsHide: true,
        },
      );
    } catch (error) {
      if (signal.aborted) throw error;
      throw Error(
        "Whisper could not transcribe this audio. Check the whisper.cpp version and tiny model, or try a shorter clip.",
      );
    }
    const minTick =
      source === "music"
        ? project.music!.start
        : Math.min(
            ...project.tracks
              .flat()
              .filter(
                (c) =>
                  !c.muted &&
                  c.volume > 0 &&
                  project.assets.some((a) => a.id === c.assetId && a.audio),
              )
              .map((c) => c.start),
          );
    return whisperWords(
      JSON.parse(await fs.readFile(output + ".json", "utf8")),
      limit,
      Math.round((minTick * 1000) / TICKS),
    );
  } finally {
    await fs.rm(temp, { recursive: true, force: true }).catch(() => {});
  }
}
