import { promises as fs } from "node:fs";
import path from "node:path";
import { runBytes } from "./media";
import { detectImpacts } from "./music-impacts";
import {
  isBeatGrid,
  MAX_BEAT_ANALYSIS_SECONDS,
  type BeatGrid,
} from "../src/slideshow-beats";

export const sampleRate = 16000;
const hop = 160,
  size = 512;
const bandEdges = [2, 6, 20, 64, 144, 256];
const window = Float64Array.from(
  { length: size },
  (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1)),
);
const reverse = Uint16Array.from({ length: size }, (_, i) => {
  let n = 0;
  for (let bit = size; bit > 1; bit >>= 1, i >>= 1) n = (n << 1) | (i & 1);
  return n;
});
const cosine = Float64Array.from({ length: size / 2 }, (_, i) =>
  Math.cos((2 * Math.PI * i) / size),
);
const sine = Float64Array.from(
  { length: size / 2 },
  (_, i) => -Math.sin((2 * Math.PI * i) / size),
);

/** Spectral flux in five bands, followed by periodicity and onset-path tracking. */
export function detectBeats(pcm: Float32Array): BeatGrid {
  const count = Math.floor(pcm.length / hop);
  const loopSeconds = pcm.length / sampleRate;
  const empty = { loopSeconds, beats: [] };
  if (count < 180) return empty;
  const re = new Float64Array(size),
    im = new Float64Array(size);
  const prev = new Float64Array(bandEdges.length - 1);
  const signal = new Float64Array(count);
  for (let f = 0; f < count; f++) {
    for (let i = 0; i < size; i++) {
      re[reverse[i]] = (pcm[f * hop + i - size / 2] ?? 0) * window[i];
      im[i] = 0;
    }
    for (let len = 2; len <= size; len *= 2) {
      const half = len / 2,
        stride = size / len;
      for (let start = 0; start < size; start += len)
        for (let k = 0; k < half; k++) {
          const a = start + k,
            b = a + half,
            c = cosine[k * stride],
            s = sine[k * stride];
          const r = c * re[b] - s * im[b],
            v = s * re[b] + c * im[b];
          re[b] = re[a] - r;
          im[b] = im[a] - v;
          re[a] += r;
          im[a] += v;
        }
    }
    for (let b = 0; b < prev.length; b++) {
      let sum = 0;
      for (let k = bandEdges[b]; k < bandEdges[b + 1]; k++)
        sum += re[k] ** 2 + im[k] ** 2;
      const value = Math.log1p(
        Math.sqrt(sum / (bandEdges[b + 1] - bandEdges[b])),
      );
      signal[f] += Math.max(0, value - prev[b]) * (b < 2 ? 1.4 : 1);
      prev[b] = value;
    }
  }
  const prefix = new Float64Array(count + 1);
  for (let i = 0; i < count; i++) prefix[i + 1] = prefix[i] + signal[i];
  const onset = signal.map((v, i) => {
    const a = Math.max(0, i - 16),
      b = Math.min(count, i + 17);
    return Math.max(0, v - (1.5 * (prefix[b] - prefix[a])) / (b - a));
  });
  const peak = onset.reduce((a, b) => Math.max(a, b), 0);
  if (peak < 0.035) return empty;
  const energy = onset.reduce((a, b) => a + b * b, 0);
  const corr = new Float64Array(201);
  for (let lag = 25; lag <= 200; lag++)
    for (let i = lag; i < count; i++)
      corr[lag] += (onset[i] * onset[i - lag]) / energy;
  let period = 0,
    merit = 0;
  for (let lag = 28; lag <= 100; lag++) {
    if (corr[lag] < corr[lag - 1] || corr[lag] < corr[lag + 1]) continue;
    const score =
      corr[lag] + 0.25 * corr[2 * lag] - 0.055 * Math.abs(Math.log2(lag / 50));
    if (score > merit) {
      merit = score;
      period = lag;
    }
  }
  if (!period || corr[period] < 0.11) return empty;

  const peaks: number[] = [];
  for (let i = 0; i < count; i++) {
    if (onset[i] < Math.max(0.025, peak * 0.1)) continue;
    let localMax = true;
    for (let k = Math.max(0, i - 5); k <= Math.min(count - 1, i + 5); k++)
      if (onset[k] > onset[i] || (onset[k] === onset[i] && k < i))
        localMax = false;
    if (localMax) peaks.push(i);
  }

  // Follow actual onsets near the estimated pulse, allowing local tempo variation.
  const typical = peaks.map((i) => onset[i]).sort((a, b) => a - b);
  const scale = typical[Math.floor(typical.length * 0.85)] || peak;
  const score = new Float64Array(peaks.length);
  const previous = new Int32Array(peaks.length).fill(-1);
  let best = -1;
  for (let i = 0; i < peaks.length; i++) {
    const loudness = Math.min(1, onset[peaks[i]] / scale);
    score[i] = 0.55 + loudness * 0.45;
    for (let j = i - 1; j >= 0; j--) {
      const gap = peaks[i] - peaks[j];
      if (gap > period * 2.28) break;
      const multiple = gap > period * 1.5 ? 2 : 1;
      const relativeError = Math.abs(gap / period - multiple);
      if (relativeError > 0.28) continue;
      const candidate =
        score[j] +
        0.55 +
        loudness * 0.45 -
        3.5 * relativeError ** 2 -
        (multiple - 1) * 0.45;
      if (candidate > score[i]) {
        score[i] = candidate;
        previous[i] = j;
      }
    }
    if (best < 0 || score[i] > score[best]) best = i;
  }
  const beats: BeatGrid["beats"] = [];
  for (let i = best; i >= 0; i = previous[i]) {
    const frame = peaks[i];
    beats.push({
      time: (frame * hop) / sampleRate,
      strength: Math.min(1, onset[frame] / scale),
    });
  }
  return beats.length < 4 ? empty : { loopSeconds, beats: beats.reverse() };
}

const pending = new Map<string, Promise<BeatGrid>>();
export function analyzeBeatFile(
  file: string,
  cache: string,
): Promise<BeatGrid> {
  const target = path.join(cache, "slideshow-beats-v2.json");
  const existing = pending.get(target);
  if (existing) return existing;
  const task = (async () => {
    // Invalidate derived data if a project-owned file is replaced externally.
    const stat = await fs.stat(file);
    const fingerprint = `${stat.size}:${stat.mtimeMs}`;
    try {
      const saved = JSON.parse(await fs.readFile(target, "utf8"));
      if (
        saved.fingerprint === fingerprint &&
        isBeatGrid(saved.grid) &&
        saved.grid.impacts !== undefined
      )
        return saved.grid;
    } catch {
      /* Missing or stale cache. */
    }

    // One slideshow cannot exceed 500 seconds. The extra margin distinguishes a
    // complete song from a truncated analysis without ever looping the truncated tail.
    const bytes = await runBytes("ffmpeg", [
      "-v",
      "error",
      "-protocol_whitelist",
      "file,pipe",
      "-i",
      file,
      "-map",
      "0:a:0",
      "-vn",
      "-ac",
      "1",
      "-ar",
      String(sampleRate),
      "-t",
      String(MAX_BEAT_ANALYSIS_SECONDS),
      "-f",
      "f32le",
      "-",
    ]);
    const pcm = new Float32Array(Math.floor(bytes.length / 4));
    for (let i = 0; i < pcm.length; i++) pcm[i] = bytes.readFloatLE(i * 4);
    const grid = {
      ...detectBeats(pcm),
      impacts: detectImpacts(pcm, sampleRate),
    };
    await fs
      .writeFile(target, JSON.stringify({ fingerprint, grid }))
      .catch(() => {});
    return grid;
  })().finally(() => pending.delete(target));
  pending.set(target, task);
  return task;
}
