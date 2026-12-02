import { newClip, TICKS, validate, type Project, type Asset } from "./core";
export const imageDurations = [0.5, 1, 2, 3, 5] as const;
export type Slideshow = {
  seconds: number;
  selected: string[];
  musicId?: string;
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
  n.tracks = [
    images.map((a, i) => ({
      ...newClip(a),
      start: i * s.seconds * TICKS,
      imageDuration: s.seconds * TICKS,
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
          sourceOut: images.length * s.seconds * TICKS,
          loop: true,
          volume: 1,
          muted: false,
        }
      : null;
  return validate(n);
}
