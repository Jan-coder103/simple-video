import { isCaptions, type Captions } from "./captions";
import type { Slideshow } from "./slideshow";
import { isBeatGrid } from "./slideshow-beats";
import { isImpactEffects, type ImpactEffects } from "./music-impacts";
import { validateColor, type ColorCorrection } from "./color";
import { isPhotoOutro, type PhotoOutro } from "./photo-outro";
import { isCutVariant } from "./slideshow-beats";
export const TICKS = 30000;
export type Asset = {
  id: string;
  name: string;
  path: string;
  kind: "image" | "video" | "audio";
  duration: number;
  width: number;
  height: number;
  audio: boolean;
};
export type Clip = {
  color?: ColorCorrection;
  videoFadeIn?: number;
  videoFadeOut?: number;
  audioFadeIn?: number;
  audioFadeOut?: number;
  id: string;
  assetId: string;
  start: number;
  sourceIn: number;
  sourceOut: number;
  speed: number;
  imageDuration: number;
  volume: number;
  muted: boolean;
  crop: { x: number; y: number; w: number; h: number };
  transform: { x: number; y: number; scale: number };
};
export type Project = {
  slideshow?: Slideshow;
  impactEffects?: ImpactEffects;
  schemaVersion: 1;
  id: string;
  name: string;
  width: number;
  height: number;
  fps: 30;
  photoOutro?: PhotoOutro;
  revision: number;
  arrangementLocked: boolean;
  assets: Asset[];
  tracks: Clip[][];
  music?: Music | null;
  captions?: Captions;
};
export function createProject(
  name: string,
  width: number,
  height: number,
): Project {
  return {
    schemaVersion: 1,
    id: crypto.randomUUID(),
    name: name.trim(),
    width,
    height,
    fps: 30,
    revision: 0,
    arrangementLocked: false,
    assets: [],
    tracks: [[], [], [], []],
  };
}
export function duration(c: Clip) {
  return c.imageDuration || Math.round((c.sourceOut - c.sourceIn) / c.speed);
}
export function validate(p: Project): Project {
  if (
    p.schemaVersion !== 1 ||
    !/^[a-zA-Z0-9_-]{1,100}$/.test(p.id) ||
    !p.name?.trim() ||
    !Number.isInteger(p.revision) ||
    p.revision < 0 ||
    p.fps !== 30 ||
    !Number.isInteger(p.width) ||
    !Number.isInteger(p.height) ||
    p.width < 2 ||
    p.height < 2 ||
    p.width > 3840 ||
    p.height > 3840 ||
    p.width % 2 !== 0 ||
    p.height % 2 !== 0 ||
    typeof p.arrangementLocked !== "boolean" ||
    p.tracks?.length !== 4 ||
    !Array.isArray(p.assets)
  )
    throw Error("Invalid project manifest");
  if (
    p.impactEffects !== undefined &&
    (!isImpactEffects(p.impactEffects) ||
      !p.assets.some(
        (a) => a.id === p.impactEffects!.musicId && a.kind === "audio",
      ))
  )
    throw Error("Invalid music impact effects");
  if (p.slideshow) {
    const s = p.slideshow;
    if (
      ![0.5, 1, 2, 3, 5].includes(s.seconds) ||
      (s.flash !== undefined && typeof s.flash !== "boolean") ||
      (s.shake !== undefined && typeof s.shake !== "boolean") ||
      (s.beatSync !== undefined && typeof s.beatSync !== "boolean") ||
      (s.beatGrid !== undefined && (!s.musicId || !isBeatGrid(s.beatGrid))) ||
      (s.cutVariant !== undefined && !isCutVariant(s.cutVariant)) ||
      (s.photoGrid !== undefined && typeof s.photoGrid !== "boolean") ||
      (s.featuredPhotoId !== undefined &&
        !p.assets.some(
          (a) => a.id === s.featuredPhotoId && a.kind === "image",
        )) ||
      !Array.isArray(s.selected) ||
      new Set(s.selected).size !== s.selected.length ||
      p.assets.filter((a) => a.kind === "image").length > 100 ||
      s.selected.some(
        (id) => !p.assets.some((a) => a.id === id && a.kind === "image"),
      ) ||
      (s.musicId !== undefined &&
        !p.assets.some(
          (a) =>
            a.id === s.musicId && a.kind === "audio" && /\.mp3$/i.test(a.name),
        ))
    )
      throw Error("Invalid images to video settings");
  }
  if (p.captions !== undefined && !isCaptions(p.captions))
    throw Error("Invalid automatic subtitles");
  const ids = new Set<string>();
  for (const a of p.assets) {
    if (
      !/^[a-zA-Z0-9_-]{1,100}$/.test(a.id) ||
      ids.has(a.id) ||
      !["video", "image", "audio"].includes(a.kind) ||
      !/^media\/[a-zA-Z0-9._-]+$/.test(a.path) ||
      !Number.isFinite(a.duration) ||
      !Number.isInteger(a.duration) ||
      a.duration < 0 ||
      (a.kind !== "image" && a.duration === 0) ||
      ![a.width, a.height].every(Number.isInteger) ||
      (a.kind !== "audio" &&
        (a.width < 1 || a.height < 1 || a.width > 50000 || a.height > 50000))
    )
      throw Error("Invalid asset");
    ids.add(a.id);
  }
  if (
    p.photoOutro !== undefined &&
    (!isPhotoOutro(p.photoOutro, p.width, p.height) ||
      p.photoOutro.tiles.some(
        (tile) =>
          !p.assets.some((a) => a.id === tile.assetId && a.kind === "image"),
      ))
  )
    throw Error("Invalid photo grid outro");
  const clips = new Set();
  for (const track of p.tracks) {
    let end = 0;
    for (const c of [...track].sort((a, b) => a.start - b.start)) {
      if (
        !/^[a-zA-Z0-9_-]{1,100}$/.test(c.id) ||
        clips.has(c.id) ||
        typeof c.muted !== "boolean" ||
        !ids.has(c.assetId) ||
        ![c.start, c.sourceIn, c.sourceOut, c.imageDuration].every(
          Number.isInteger,
        ) ||
        c.start < end ||
        c.sourceIn < 0 ||
        c.sourceOut < c.sourceIn ||
        ![0.25, 0.5, 1, 1.5, 2].includes(c.speed) ||
        duration(c) <= 0 ||
        ![
          c.volume,
          c.transform?.x,
          c.transform?.y,
          c.transform?.scale,
          c.crop?.x,
          c.crop?.y,
          c.crop?.w,
          c.crop?.h,
        ].every(Number.isFinite) ||
        c.crop.x < 0 ||
        c.crop.y < 0 ||
        c.crop.w <= 0 ||
        c.crop.h <= 0 ||
        c.crop.x + c.crop.w > 1 ||
        c.crop.y + c.crop.h > 1 ||
        c.volume < 0 ||
        c.volume > 2 ||
        c.transform.scale <= 0
      )
        throw Error("Invalid or overlapping clip");
      for (const kind of ["video", "audio"] as const) {
        const fi = c[kind === "video" ? "videoFadeIn" : "audioFadeIn"] ?? 0,
          fo = c[kind === "video" ? "videoFadeOut" : "audioFadeOut"] ?? 0;
        if (
          ![fi, fo].every((v) => Number.isInteger(v) && v >= 0) ||
          fi + fo > duration(c)
        )
          throw Error("Fades must fit inside the clip");
      }
      if (c.color !== undefined) validateColor(c.color);
      clips.add(c.id);
      end = c.start + duration(c);
    }
  }
  for (const c of p.tracks.flat()) {
    const a = p.assets.find((a) => a.id === c.assetId)!;
    if (
      a.kind === "audio" ||
      (a.kind === "image"
        ? c.imageDuration <= 0
        : c.imageDuration !== 0 || c.sourceOut > a.duration)
    )
      throw Error("Clip exceeds available source");
  }
  if (p.music) {
    const m = p.music,
      a = p.assets.find((a) => a.id === m.assetId);
    if (
      !a ||
      !a.audio ||
      ![m.start, m.sourceIn, m.sourceOut].every(Number.isInteger) ||
      m.start < 0 ||
      m.sourceIn < 0 ||
      m.sourceOut <= m.sourceIn ||
      (!m.loop && m.sourceOut > a.duration) ||
      (m.loop !== undefined && typeof m.loop !== "boolean") ||
      m.sourceIn >= a.duration ||
      ![m.audioFadeIn ?? 0, m.audioFadeOut ?? 0].every(
        (v) => Number.isInteger(v) && v >= 0,
      ) ||
      (m.audioFadeIn ?? 0) + (m.audioFadeOut ?? 0) > m.sourceOut - m.sourceIn ||
      typeof m.muted !== "boolean" ||
      !Number.isFinite(m.volume) ||
      m.volume < 0 ||
      m.volume > 2
    )
      throw Error("Invalid music clip");
  }
  return p;
}
export function newClip(a: Asset): Clip {
  return {
    id: crypto.randomUUID(),
    assetId: a.id,
    start: 0,
    sourceIn: 0,
    sourceOut: a.duration,
    speed: 1,
    imageDuration: a.kind === "image" ? 5 * TICKS : 0,
    volume: 1,
    muted: false,
    crop: { x: 0, y: 0, w: 1, h: 1 },
    transform: { x: 0, y: 0, scale: 1 },
  };
}
export function arrange(
  p: Project,
  clip: Clip,
  track: number,
  index: number,
): Project {
  if (p.arrangementLocked) throw Error("Arrangement is locked");
  const n = structuredClone(p);
  n.tracks = n.tracks.map((t) => t.filter((c) => c.id !== clip.id));
  n.tracks[track].splice(index, 0, structuredClone(clip));
  for (const t of n.tracks) {
    let start = 0;
    for (const c of t) {
      c.start = start;
      start += duration(c);
    }
  }
  return validate(n);
}
export class History {
  private past: Project[] = [];
  private future: Project[] = [];
  constructor(public project: Project) {}
  commit(next: Project) {
    validate(next);
    this.past.push(structuredClone(this.project));
    this.future = [];
    this.project = { ...next, revision: this.project.revision + 1 };
  }
  undo() {
    const p = this.past.pop();
    if (p) {
      this.future.push(this.project);
      this.project = {
        ...p,
        revision: this.project.revision + 1,
        arrangementLocked:
          p.arrangementLocked || this.project.arrangementLocked,
      };
    }
  }
  redo() {
    const p = this.future.pop();
    if (p) {
      this.past.push(this.project);
      this.project = { ...p, revision: this.project.revision + 1 };
    }
  }
}

export type Music = {
  loop?: boolean;
  audioFadeIn?: number;
  audioFadeOut?: number;
  assetId: string;
  start: number;
  sourceIn: number;
  sourceOut: number;
  volume: number;
  muted: boolean;
};
export function projectDuration(p: Project) {
  return Math.max(
    0,
    ...p.tracks.flat().map((c) => c.start + duration(c)),
    p.music ? p.music.start + p.music.sourceOut - p.music.sourceIn : 0,
  );
}
export function edit(
  p: Project,
  operation: (next: Project) => void,
  lock = true,
) {
  const n = structuredClone(p);
  operation(n);
  n.tracks.forEach((t) => t.sort((a, b) => a.start - b.start));
  n.arrangementLocked = n.arrangementLocked || lock;
  return validate(n);
}
export function split(p: Project, tick: number, ids: string[] = []) {
  tick = Math.round(tick);
  let changed = false;
  const n = edit(p, (n) => {
    n.tracks = n.tracks.map((track) =>
      track.flatMap((c) => {
        const offset = tick - c.start;
        if (
          (ids.length && !ids.includes(c.id)) ||
          offset <= 0 ||
          offset >= duration(c)
        )
          return [c];
        changed = true;
        const right = {
          ...structuredClone(c),
          id: crypto.randomUUID(),
          start: tick,
        };
        if (c.imageDuration) {
          right.imageDuration = c.imageDuration - offset;
          c.imageDuration = offset;
        } else {
          const cut = c.sourceIn + Math.round(offset * c.speed);
          if (cut <= c.sourceIn || cut >= c.sourceOut) return [c];
          right.sourceIn = cut;
          c.sourceOut = cut;
        }
        return [c, right];
      }),
    );
  });
  return changed ? n : p;
}
export type CopiedClip = { clip: Clip; track: number; offset: number };
/**
 * Ripple-insert copies at `tick`. Only the tracks receiving a copy move:
 * clips starting at or after the insertion point shift by the copied block's
 * span, and a clip crossing the insertion point is split so its right part
 * continues after the inserted block. Other tracks, music and captions keep
 * their timing. Returns the inserted clip ids in copy order.
 */
export function insertClipCopies(
  p: Project,
  copies: CopiedClip[],
  tick: number,
): { project: Project; ids: string[] } {
  tick = Math.round(tick);
  if (
    !copies.length ||
    tick < 0 ||
    copies.some(
      (copy) =>
        !Number.isInteger(copy.track) ||
        copy.track < 0 ||
        copy.track > 3 ||
        !Number.isInteger(copy.offset) ||
        copy.offset < 0,
    )
  )
    throw Error("Copy a clip and place the playhead inside the timeline");
  const span = Math.max(
    ...copies.map((copy) => copy.offset + duration(copy.clip)),
  );
  const ids = copies.map(() => crypto.randomUUID());
  const project = edit(p, (n) => {
    for (const track of new Set(copies.map((copy) => copy.track))) {
      n.tracks[track] = n.tracks[track].flatMap((c) => {
        const end = c.start + duration(c);
        if (end <= tick) return [c];
        if (c.start >= tick) {
          c.start += span;
          return [c];
        }
        const offset = tick - c.start;
        const right = {
          ...structuredClone(c),
          id: crypto.randomUUID(),
          start: tick + span,
        };
        if (c.imageDuration) {
          right.imageDuration = c.imageDuration - offset;
          c.imageDuration = offset;
        } else {
          const cut = c.sourceIn + Math.round(offset * c.speed);
          if (cut <= c.sourceIn || cut >= c.sourceOut)
            throw Error("Move the playhead to a clip boundary to paste here");
          right.sourceIn = cut;
          c.sourceOut = cut;
        }
        // The cut becomes a hard edit: the left part keeps only its fade-in,
        // the right part only its fade-out, each clamped to its new length.
        delete c.videoFadeOut;
        delete c.audioFadeOut;
        delete right.videoFadeIn;
        delete right.audioFadeIn;
        if (c.videoFadeIn) c.videoFadeIn = Math.min(c.videoFadeIn, offset);
        if (c.audioFadeIn) c.audioFadeIn = Math.min(c.audioFadeIn, offset);
        const rightDuration = duration(right);
        if (right.videoFadeOut)
          right.videoFadeOut = Math.min(right.videoFadeOut, rightDuration);
        if (right.audioFadeOut)
          right.audioFadeOut = Math.min(right.audioFadeOut, rightDuration);
        return [c, right];
      });
    }
    copies.forEach((copy, i) => {
      n.tracks[copy.track].push({
        ...structuredClone(copy.clip),
        id: ids[i],
        start: tick + copy.offset,
      });
    });
  });
  return { project, ids };
}
export function removeClips(p: Project, ids: string[]) {
  return edit(p, (n) => {
    n.tracks = n.tracks.map((t) => t.filter((c) => !ids.includes(c.id)));
  });
}
export function moveClips(
  p: Project,
  ids: string[],
  delta: number,
  trackDelta: number,
) {
  return edit(p, (n) => {
    const moving: { clip: Clip; track: number }[] = [];
    n.tracks.forEach((t, i) => {
      for (const clip of t)
        if (ids.includes(clip.id)) moving.push({ clip, track: i + trackDelta });
    });
    if (!moving.length) throw Error("Select clips to move");
    if (
      moving.some((m) => m.track < 0 || m.track > 3 || m.clip.start + delta < 0)
    )
      throw Error("Keep clips inside the timeline and its four tracks");
    n.tracks = n.tracks.map((t) => t.filter((c) => !ids.includes(c.id)));
    for (const m of moving) {
      m.clip.start += Math.round(delta);
      n.tracks[m.track].push(m.clip);
    }
  });
}
export function updateClip(
  p: Project,
  id: string,
  patch: Partial<Clip>,
  lock = true,
) {
  return edit(
    p,
    (n) => {
      const c = n.tracks.flat().find((c) => c.id === id);
      if (!c) throw Error("Select a clip");
      Object.assign(c, structuredClone(patch));
    },
    lock,
  );
}
export function trim(
  p: Project,
  id: string,
  edge: "left" | "right",
  tick: number,
) {
  return edit(p, (n) => {
    const c = n.tracks.flat().find((c) => c.id === id);
    if (!c) throw Error("Select a clip");
    const end = c.start + duration(c);
    if (tick < 0 || (edge === "left" ? tick >= end : tick <= c.start))
      throw Error("Keep a positive clip duration");
    if (edge === "left") {
      const offset = tick - c.start;
      if (c.imageDuration) c.imageDuration -= offset;
      else c.sourceIn += Math.round(offset * c.speed);
      c.start = tick;
    } else {
      if (c.imageDuration) c.imageDuration = tick - c.start;
      else c.sourceOut = c.sourceIn + Math.round((tick - c.start) * c.speed);
    }
  });
}
export function gapAt(
  p: Project,
  track: number,
  tick: number,
): { start: number; end: number } | null {
  let end = 0;
  for (const c of [...p.tracks[track]].sort((a, b) => a.start - b.start)) {
    if (tick >= end && tick < c.start) return { start: end, end: c.start };
    end = c.start + duration(c);
  }
  return null;
}
export function removeGap(p: Project, track: number, tick: number) {
  const gap = gapAt(p, track, tick);
  if (!gap) throw Error("Select a bounded gap before or between clips");
  return edit(p, (n) => {
    for (const c of n.tracks[track])
      if (c.start >= gap.end) c.start -= gap.end - gap.start;
  });
}
export function snapTick(
  tick: number,
  p: Project,
  playhead: number,
  zoom: number,
  exclude: string[] = [],
) {
  const edges = [
    0,
    playhead,
    ...p.tracks
      .flat()
      .filter((c) => !exclude.includes(c.id))
      .flatMap((c) => [c.start, c.start + duration(c)]),
  ];
  const closest = edges.reduce(
    (a, b) => (Math.abs(b - tick) < Math.abs(a - tick) ? b : a),
    edges[0],
  );
  return Math.abs(closest - tick) <= (8 * TICKS) / zoom
    ? closest
    : Math.max(0, Math.round(tick));
}

/**
 * Snap a clip move by either edge of the moving selection: the leftmost
 * start and the rightmost end both dock to clip edges, the timeline start
 * and the playhead, whichever is closest within the pixel threshold.
 */
export function snapClipMove(
  p: Project,
  ids: string[],
  delta: number,
  playhead: number,
  zoom: number,
) {
  const moving = p.tracks.flat().filter((c) => ids.includes(c.id));
  if (!moving.length) return Math.round(delta);
  const left = Math.min(...moving.map((c) => c.start)),
    right = Math.max(...moving.map((c) => c.start + duration(c))),
    threshold = (8 * TICKS) / zoom,
    edges = [
      0,
      playhead,
      ...p.tracks
        .flat()
        .filter((c) => !ids.includes(c.id))
        .flatMap((c) => [c.start, c.start + duration(c)]),
    ];
  let best: { adjustment: number; edge: number } | undefined;
  for (const edge of edges)
    for (const [side, bound] of [
      [0, left],
      [1, right],
    ] as const) {
      const adjustment = edge - (bound + delta);
      if (Math.abs(adjustment) > threshold || left + delta + adjustment < 0)
        continue;
      if (
        !best ||
        Math.abs(adjustment) < Math.abs(best.adjustment) ||
        (Math.abs(adjustment) === Math.abs(best.adjustment) && side < best.edge)
      )
        best = { adjustment, edge: side };
    }
  const snapped = Math.max(-left, Math.round(delta + (best?.adjustment ?? 0)));
  return snapped === 0 ? 0 : snapped;
}

export function removeAsset(p: Project, id: string): Project {
  const n = structuredClone(p);
  if (n.photoOutro?.tiles.some((tile) => tile.assetId === id))
    delete n.photoOutro;
  n.assets = n.assets.filter((a) => a.id !== id);
  n.tracks = n.tracks.map((track) =>
    track.filter((clip) => clip.assetId !== id),
  );
  if (n.music?.assetId === id) n.music = null;
  if (n.impactEffects?.musicId === id) delete n.impactEffects;
  if (n.slideshow) {
    if (n.slideshow.featuredPhotoId === id) delete n.slideshow.featuredPhotoId;
    n.slideshow.selected = n.slideshow.selected.filter(
      (selected) => selected !== id,
    );
    if (n.slideshow.musicId === id) {
      delete n.slideshow.musicId;
      delete n.slideshow.beatGrid;
    }
  }
  return validate(n);
}
