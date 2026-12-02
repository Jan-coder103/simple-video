import { duration, TICKS, type Asset, type Project } from "./core";
export const PREVIEW_CHUNK_SECONDS = 30;
export type PreviewRequest = { assetId: string; start: number };
export type PreviewResult = PreviewRequest & {
  status: "queued" | "running" | "ready" | "failed";
  error?: string;
};
export const previewKey = (r: PreviewRequest) => `${r.assetId}:${r.start}`;
export const chunkStart = (seconds: number) =>
  Math.floor(Math.max(0, seconds) / PREVIEW_CHUNK_SECONDS) *
  PREVIEW_CHUNK_SECONDS;
/** Active footage first, then upcoming cuts, then other imported videos. */
export function previewPlan(p: Project, tick: number): PreviewRequest[] {
  const requests: PreviewRequest[] = [];
  const limit = 12;
  const seen = new Set<string>();
  const assets = new Map(p.assets.map((a) => [a.id, a]));
  const add = (asset: Asset | undefined, seconds: number) => {
    if (
      requests.length >= limit ||
      asset?.kind !== "video" ||
      seconds >= asset.duration / TICKS
    )
      return;
    const r = { assetId: asset.id, start: chunkStart(seconds) };
    const key = previewKey(r);
    if (!seen.has(key)) {
      seen.add(key);
      requests.push(r);
    }
  };
  const clips = p.tracks
    .flat()
    .filter((c) => c.start <= tick + 10 * TICKS && c.start + duration(c) > tick)
    .sort((a, b) => a.start - b.start);
  const active = clips.filter(
    (c) => c.start <= tick && tick < c.start + duration(c),
  );
  for (const c of active)
    add(
      assets.get(c.assetId),
      (c.sourceIn + (tick - c.start) * c.speed) / TICKS,
    );
  for (const c of active) {
    const from = (c.sourceIn + (tick - c.start) * c.speed) / TICKS;
    if (chunkStart(from) + PREVIEW_CHUNK_SECONDS < c.sourceOut / TICKS)
      add(assets.get(c.assetId), chunkStart(from) + PREVIEW_CHUNK_SECONDS);
  }
  for (const c of clips.filter(
    (c) => c.start > tick && c.start <= tick + 10 * TICKS,
  ))
    add(assets.get(c.assetId), c.sourceIn / TICKS);
  for (const a of p.assets) {
    if (requests.length === limit) break;
    add(a, 0);
  }
  return requests;
}
