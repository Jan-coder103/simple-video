export const IMPACT_GAP = 3; // seconds; never render a strobe or hit every beat
export const IMPACT_GAP_FRAMES = IMPACT_GAP * 30;
const MAX_SLIDESHOW_FRAMES = 500 * 30;
export const MAX_IMPACTS = Math.ceil(540 / IMPACT_GAP);
export type ImpactToggles = { flash?: boolean; shake?: boolean };
export type ImpactEffects = ImpactToggles & {
  musicId: string;
  frames: number[];
};

export function isImpactEffects(value: unknown): value is ImpactEffects {
  if (!value || typeof value !== "object") return false;
  const { musicId, frames, flash, shake } = value as ImpactEffects;
  return (
    typeof musicId === "string" &&
    Array.isArray(frames) &&
    frames.length <= MAX_IMPACTS &&
    (flash === undefined || typeof flash === "boolean") &&
    (shake === undefined || typeof shake === "boolean") &&
    frames.every(
      (frame, i) =>
        Number.isInteger(frame) &&
        frame >= 0 &&
        frame < MAX_SLIDESHOW_FRAMES &&
        (!i || frame - frames[i - 1] >= IMPACT_GAP_FRAMES),
    )
  );
}

export function impactFrames(
  times: number[],
  loopSeconds: number,
  endFrame: number,
) {
  const frames: number[] = [];
  if (!times.length || loopSeconds < 1) return frames;
  for (let loop = 0; loop * loopSeconds * 30 < endFrame; loop++) {
    for (const time of times) {
      const frame = Math.round((time + loop * loopSeconds) * 30);
      if (frame >= endFrame) break;
      if (!frames.length || frame - frames.at(-1)! >= IMPACT_GAP_FRAMES)
        frames.push(frame);
    }
  }
  return frames;
}

// The same discrete samples are used by Canvas and FFmpeg.
export const FLASH = [0.2, 0.1, 0.04];
export const SHAKE = [
  [1, -0.5],
  [-0.75, 0.65],
  [0.5, -0.35],
  [-0.3, 0.23],
  [0.12, -0.12],
];
export function shakeGeometry(width: number, height: number) {
  const x = Math.max(1, Math.round(width * 0.018));
  const y = Math.max(1, Math.round(height * 0.018));
  return {
    width: width + 2 * x,
    height: height + 2 * y,
    offsets: SHAKE.map(([dx, dy]) => [
      Math.round(dx * x) - x,
      Math.round(dy * y) - y,
    ]),
  };
}
export function impactOffset(frames: number[], frame: number) {
  let left = 0,
    right = frames.length;
  while (left < right) {
    const mid = (left + right) >> 1;
    if (frames[mid] <= frame) left = mid + 1;
    else right = mid;
  }
  return left ? frame - frames[left - 1] : Infinity;
}
