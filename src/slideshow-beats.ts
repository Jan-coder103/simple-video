import { IMPACT_GAP, MAX_IMPACTS } from "./music-impacts";
export type BeatGrid = {
  loopSeconds: number;
  impacts?: number[];
  beats: { time: number; strength: number }[];
};

export type CutVariant = "calm" | "dynamic" | "strong";

export function isCutVariant(value: unknown): value is CutVariant {
  return value === "calm" || value === "dynamic" || value === "strong";
}

type CutProfile = {
  shiftRatio: number;
  minShift: number;
  maxShift: number;
  minHold: number;
  maxHold: number;
  distanceCost: number;
  strengthBonus: number;
  holdCost: number;
  minStrength: number;
};

const defaultProfile: CutProfile = {
  shiftRatio: 0.45,
  minShift: 6,
  maxShift: 24,
  minHold: 0.5,
  maxHold: 1.65,
  distanceCost: 0.55,
  strengthBonus: 0.4,
  holdCost: 0.3,
  minStrength: 0,
};

const profiles: Record<CutVariant, CutProfile> = {
  calm: {
    ...defaultProfile,
    shiftRatio: 0.24,
    minShift: 3,
    maxShift: 12,
    minHold: 0.72,
    maxHold: 1.28,
    distanceCost: 0.85,
    strengthBonus: 0.15,
    holdCost: 2,
    minStrength: 0.1,
  },
  dynamic: {
    ...defaultProfile,
    shiftRatio: 0.64,
    minShift: 8,
    maxShift: 36,
    minHold: 0.42,
    maxHold: 1.8,
    distanceCost: 0.36,
    strengthBonus: 0.65,
    holdCost: 0.12,
    minStrength: 0.1,
  },
  strong: {
    ...defaultProfile,
    shiftRatio: 0.6,
    minShift: 7,
    maxShift: 34,
    distanceCost: 0.5,
    strengthBonus: 0.5,
    minStrength: 0.72,
  },
};

export const MAX_BEAT_ANALYSIS_SECONDS = 540;
export const MAX_BEATS = 2800;

export function isBeatGrid(value: unknown): value is BeatGrid {
  if (!value || typeof value !== "object") return false;
  const { loopSeconds, beats, impacts } = value as BeatGrid;
  return (
    Number.isFinite(loopSeconds) &&
    loopSeconds >= 0 &&
    loopSeconds <= MAX_BEAT_ANALYSIS_SECONDS &&
    (impacts === undefined ||
      (Array.isArray(impacts) &&
        impacts.length <= MAX_IMPACTS &&
        impacts.every(
          (t, i) =>
            Number.isFinite(t) &&
            t >= 0 &&
            t < loopSeconds &&
            loopSeconds >= 1 &&
            (!i || t - impacts[i - 1] >= IMPACT_GAP - 1e-8),
        ))) &&
    Array.isArray(beats) &&
    beats.length <= MAX_BEATS &&
    (!beats.length || loopSeconds >= 1.8) &&
    beats.every(
      (b, i) =>
        !!b &&
        Number.isFinite(b.time) &&
        b.time >= 0 &&
        b.time < loopSeconds &&
        (!i || b.time > beats[i - 1].time) &&
        Number.isFinite(b.strength) &&
        b.strength >= 0 &&
        b.strength <= 1,
    )
  );
}

/** Pick ordered frame boundaries. Fixed cuts are candidates where no beat fits. */
export function slideshowFrames(
  count: number,
  seconds: number,
  grid?: BeatGrid,
  variant?: CutVariant,
) {
  const step = Math.round(seconds * 30),
    end = count * step;
  const fixed = Array.from({ length: count + 1 }, (_, i) => i * step);
  if (count < 2 || !isBeatGrid(grid) || grid.beats.length < 4) return fixed;

  const profile = variant ? profiles[variant] : defaultProfile;
  const accents = new Map<number, number>();
  for (let loop = 0; loop * grid.loopSeconds < end / 30; loop++) {
    for (const b of grid.beats) {
      if (b.strength < profile.minStrength) continue;
      const frame = Math.round((loop * grid.loopSeconds + b.time) * 30);
      if (frame > 0 && frame < end)
        accents.set(frame, Math.max(b.strength, accents.get(frame) ?? 0));
    }
  }

  type Choice = { frame: number; cost: number; previous: number };
  const maxShift = Math.min(
    profile.maxShift,
    Math.max(profile.minShift, Math.round(step * profile.shiftRatio)),
  );
  const minHold = Math.max(1, Math.ceil(step * profile.minHold)),
    maxHold = Math.floor(step * profile.maxHold);
  const rows: Choice[][] = [[{ frame: 0, cost: 0, previous: -1 }]];
  for (let i = 1; i <= count; i++) {
    const wanted = fixed[i],
      last = i === count;
    const prev = rows[i - 1],
      row: Choice[] = [];
    for (
      let f = last ? end : Math.max(1, wanted - maxShift);
      f <= (last ? end : Math.min(end - 1, wanted + maxShift));
      f++
    ) {
      const strength = accents.get(f);
      if (f !== wanted && strength === undefined) continue;
      const base = last
        ? 0
        : strength === undefined
          ? 1
          : (profile.distanceCost * Math.abs(f - wanted)) / maxShift -
            profile.strengthBonus * strength;
      let cost = Infinity,
        previous = -1;
      for (let j = 0; j < prev.length; j++) {
        const hold = f - prev[j].frame;
        if (hold < minHold || hold > maxHold) continue;
        const candidate =
          prev[j].cost + base + profile.holdCost * ((hold - step) / step) ** 2;
        if (candidate < cost) {
          cost = candidate;
          previous = j;
        }
      }
      if (previous !== -1) row.push({ frame: f, cost, previous });
    }
    rows.push(row);
  }
  let j = 0;
  for (let i = count; i >= 1; i--) {
    const choice = rows[i][j];
    if (!choice) return fixed;
    fixed[i] = choice.frame;
    j = choice.previous;
  }
  return fixed;
}
