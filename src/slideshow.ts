import type { CutVariant } from "./slideshow-beats";
import { planPhotoOutro } from "./photo-outro";
import { newClip, TICKS, validate, type Project, type Asset } from "./core";
import { isBeatGrid, slideshowFrames, type BeatGrid } from "./slideshow-beats";
import { impactFrames, type ImpactToggles } from "./music-impacts";
export const imageDurations = [0.5, 1, 2, 3, 5] as const;
export type Slideshow = ImpactToggles & {
  seconds: number;
  selected: string[];
  musicId?: string;
  cutVariant?: CutVariant;
  photoGrid?: boolean;
  featuredPhotoId?: string;
  beatSync?: boolean;
  beatGrid?: BeatGrid;
};
export function orderedImages(p: Project): Asset[] {
  const images = p.assets.filter((a) => a.kind === "image");
  const selected = p.slideshow?.selected ?? [];
  return [
    ...selected.map((id) => images.find((a) => a.id === id)!),
    ...images
      .filter((a) => !selected.includes(a.id))
      .sort(
        (a, b) =>
          a.name.localeCompare(b.name, "en", {
            numeric: true,
            sensitivity: "base",
          }) || a.id.localeCompare(b.id),
      ),
  ];
}
export function toggleImage(p: Project, id: string): Project {
  const n = structuredClone(p),
    s = n.slideshow!;
  const index = s.selected.indexOf(id);
  if (index >= 0) s.selected = s.selected.slice(index + 1);
  else s.selected.push(id);
  return buildSlideshow(n);
}
export function buildSlideshow(p: Project): Project {
  const n = structuredClone(p),
    s = n.slideshow!;
  const images = orderedImages(n);
  const edges = slideshowFrames(
    images.length,
    s.seconds,
    s.beatSync && s.musicId ? s.beatGrid : undefined,
    s.cutVariant,
  );
  const frameTicks = TICKS / 30;
  if (s.photoGrid)
    n.photoOutro = planPhotoOutro(
      images,
      s.featuredPhotoId,
      n.width,
      n.height,
      edges.at(-1)!,
      s.musicId ? s.beatGrid : undefined,
    );
  else delete n.photoOutro;
  n.tracks = [
    images.map((a, i) => ({
      ...newClip(a),
      start: edges[i] * frameTicks,
      imageDuration: (edges[i + 1] - edges[i]) * frameTicks,
    })),
    [],
    [],
    [],
  ];
  const audio = n.assets.find((a) => a.id === s.musicId);
  n.music =
    audio && images.length
      ? {
          assetId: audio.id,
          start: 0,
          sourceIn: 0,
          sourceOut: edges.at(-1)! * frameTicks,
          loop: true,
          volume: 1,
          muted: false,
        }
      : null;
  delete n.impactEffects;
  if (audio && (s.flash || s.shake) && isBeatGrid(s.beatGrid)) {
    const frames = impactFrames(
      s.beatGrid.impacts ?? [],
      s.beatGrid.loopSeconds,
      edges.at(-1)!,
    );
    if (frames.length)
      n.impactEffects = {
        musicId: audio.id,
        flash: s.flash,
        shake: s.shake,
        frames,
      };
  }
  return validate(n);
}
