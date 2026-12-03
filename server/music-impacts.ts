import { IMPACT_GAP } from "../src/music-impacts";

// Track a bass and full-band energy envelope in 10 ms blocks. Sustained contrast
// ignores an isolated transient, and a short attack test locates the actual hit.
export function detectImpacts(pcm: Float32Array, sampleRate: number): number[] {
  const hop = Math.round(sampleRate / 100),
    count = Math.floor(pcm.length / hop);
  if (count < 135) return [];
  const bass = new Float64Array(count + 1),
    full = new Float64Array(count + 1);
  const lowpass = 1 - Math.exp((-2 * Math.PI * 150) / sampleRate);
  const dcRemoval = 1 - Math.exp((-2 * Math.PI * 28) / sampleRate);
  let low = 0,
    dc = 0;
  let max = 0;
  for (let i = 0; i < count; i++) {
    let b = 0,
      a = 0;
    for (let j = 0; j < hop; j++) {
      const v = pcm[i * hop + j];
      low += lowpass * (v - low);
      dc += dcRemoval * (v - dc);
      b += (low - dc) ** 2;
      a += v * v;
    }
    const rms = Math.sqrt(a / hop);
    max = Math.max(max, rms);
    bass[i + 1] = bass[i] + Math.sqrt(b / hop);
    full[i + 1] = full[i] + rms;
  }
  if (max < 0.01) return [];
  const mean = (v: Float64Array, a: number, b: number) =>
    (v[b] - v[a]) / (b - a);
  const candidates: { at: number; score: number }[] = [];
  for (let i = 65; i + 55 < count; i++) {
    const history = Math.max(0, i - 130);
    const before = mean(full, history, i - 12);
    const after = mean(full, i, i + 55);
    const quiet = Math.max(0.006, max * 0.1);
    if (after < Math.max(quiet, before * 1.24)) continue;
    if (mean(full, i + 20, i + 55) < Math.max(quiet * 0.75, before * 1.15))
      continue;
    const bassBefore = mean(bass, history, i - 12);
    const bassAfter = mean(bass, i, i + 55);
    const bassRise = (bassAfter - bassBefore) / (bassBefore + quiet * 0.35);
    const fullRise = (after - before) / (before + quiet);
    if (bassRise < 0.63 && fullRise < 0.61) continue;
    const shortBefore = mean(full, i - 10, i);
    const shortAfter = mean(full, i, i + 10);
    const bassAttack = mean(bass, i, i + 10) - mean(bass, i - 10, i);
    const attack = shortAfter - shortBefore + bassAttack;
    if (attack <= Math.max(0.003, after * 0.17)) continue;
    const score =
      (attack / (after + quiet)) * (1 + Math.min(2, bassRise + fullRise));
    candidates.push({ at: i, score });
  }
  candidates.sort((a, b) => b.score - a.score || a.at - b.at);
  const picked: number[] = [];
  for (const { at } of candidates)
    if (picked.every((v) => Math.abs(v - at) >= IMPACT_GAP * 100))
      picked.push(at);
  return picked.sort((a, b) => a - b).map((i) => (i * hop) / sampleRate);
}
