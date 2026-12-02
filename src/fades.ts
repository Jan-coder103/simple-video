import type { Clip } from "./core";
export function fadeLevel(
  c: Pick<
    Clip,
    "start" | "videoFadeIn" | "videoFadeOut" | "audioFadeIn" | "audioFadeOut"
  >,
  length: number,
  tick: number,
  kind: "video" | "audio",
) {
  const offset = tick - c.start,
    fi = c[kind === "video" ? "videoFadeIn" : "audioFadeIn"] || 0,
    fo = c[kind === "video" ? "videoFadeOut" : "audioFadeOut"] || 0;
  return Math.max(
    0,
    Math.min(1, fi ? offset / fi : 1, fo ? (length - offset) / fo : 1),
  );
}
