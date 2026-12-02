import { duration, type Project } from "./core";
// One fixed project gain avoids pumping at clip boundaries while keeping even
// full-scale overlapping sources inside [-1,1]. Non-overlapping clips add no cost.
export function mixGain(p: Project) {
  const edges: { time: number; delta: number }[] = [];
  for (const c of p.tracks.flat())
    if (!c.muted && p.assets.find((a) => a.id === c.assetId)?.audio) {
      edges.push(
        { time: c.start, delta: c.volume },
        { time: c.start + duration(c), delta: -c.volume },
      );
    }
  if (p.music && !p.music.muted) {
    const m = p.music;
    edges.push(
      { time: m.start, delta: m.volume },
      { time: m.start + m.sourceOut - m.sourceIn, delta: -m.volume },
    );
  }
  edges.sort((a, b) => a.time - b.time || a.delta - b.delta);
  let total = 0,
    peak = 1;
  for (const edge of edges) {
    total += edge.delta;
    peak = Math.max(peak, total);
  }
  return 1 / peak;
}
