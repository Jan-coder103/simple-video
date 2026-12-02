import { duration, TICKS, type Project, type Clip, type Asset } from "./core";
export function frameAt(
  project: Project,
  tick: number,
): { clip: Clip; asset: Asset; sourceSeconds: number }[] {
  return project.tracks.flatMap((track) =>
    track
      .filter((c) => c.start <= tick && tick < c.start + duration(c))
      .map((clip) => ({
        clip,
        asset: project.assets.find((a) => a.id === clip.assetId)!,
        sourceSeconds:
          (clip.sourceIn + (tick - clip.start) * clip.speed) / TICKS,
      })),
  );
}

/** Search sorted, non-overlapping tracks. Include the first upcoming cut within the lookahead. */
export function nearbyClips(tracks: Clip[][], tick: number, until = tick) {
  const clips: Clip[] = [];
  for (const track of tracks) {
    let lo = 0,
      hi = track.length;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (track[mid].start <= tick) lo = mid + 1;
      else hi = mid;
    }
    const active = track[lo - 1],
      next = track[lo];
    if (active && tick < active.start + duration(active)) clips.push(active);
    if (next && next.start <= until) clips.push(next);
  }
  return clips;
}

export function geometry(p: Project, c: Clip, a: Asset) {
  const sx = Math.min(a.width - 1, Math.floor(a.width * c.crop.x)),
    sy = Math.min(a.height - 1, Math.floor(a.height * c.crop.y)),
    sw = Math.max(1, Math.min(a.width - sx, Math.round(a.width * c.crop.w))),
    sh = Math.max(1, Math.min(a.height - sy, Math.round(a.height * c.crop.h))),
    ratio = Math.min(
      (p.width * c.transform.scale) / sw,
      (p.height * c.transform.scale) / sh,
    ),
    w = Math.max(2, Math.round((sw * ratio) / 2) * 2),
    h = Math.max(2, Math.round((sh * ratio) / 2) * 2);
  return {
    sx,
    sy,
    sw,
    sh,
    w,
    h,
    x: Math.round((p.width - w) / 2 + p.width * c.transform.x),
    y: Math.round((p.height - h) / 2 + p.height * c.transform.y),
  };
}
