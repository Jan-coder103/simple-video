import { isBeatGrid, type BeatGrid } from "./slideshow-beats";

export type PhotoTile = {
  assetId: string;
  x: number;
  y: number;
  width: number;
  height: number;
  showFrame: number;
};
export type PhotoOutro = {
  startFrame: number;
  endFrame: number;
  tiles: PhotoTile[];
};

export const PHOTO_OUTRO_COLOR = "#101820";
const FPS = 30;
const MAX_FRAMES = 500 * FPS; // 100 images, up to 5 seconds each

export function isPhotoOutro(
  value: unknown,
  width: number,
  height: number,
): value is PhotoOutro {
  if (!value || typeof value !== "object") return false;
  const { startFrame, endFrame, tiles } = value as PhotoOutro;
  const int = Number.isSafeInteger;
  if (
    !int(startFrame) ||
    !int(endFrame) ||
    startFrame < 1 ||
    endFrame > MAX_FRAMES ||
    startFrame >= endFrame ||
    endFrame - startFrame > 72 ||
    !Array.isArray(tiles) ||
    tiles.length < 2 ||
    tiles.length > 9
  )
    return false;
  const ids = new Set<string>();
  for (const [i, t] of tiles.entries()) {
    if (
      !t ||
      typeof t.assetId !== "string" ||
      !/^[a-zA-Z0-9_-]{1,100}$/.test(t.assetId) ||
      ids.has(t.assetId) ||
      ![t.x, t.y, t.width, t.height, t.showFrame].every(int) ||
      t.x < 0 ||
      t.y < 0 ||
      t.width < 2 ||
      t.height < 2 ||
      t.x + t.width > width ||
      t.y + t.height > height ||
      t.showFrame < startFrame ||
      t.showFrame >= endFrame ||
      (!i ? t.showFrame !== startFrame : t.showFrame < tiles[i - 1].showFrame)
    )
      return false;
    ids.add(t.assetId);
  }
  return true;
}

/** Find the last nearby accented beat while leaving time to see the full grid. */
function outroStart(end: number, grid?: BeatGrid) {
  // Very short sequences keep at least half the video in the regular view.
  const earliest = Math.max(1, end - 72, Math.ceil(end * 0.5));
  const latest = Math.max(earliest, end - 18);
  const target = Math.max(earliest, Math.min(latest, end - 39));
  if (!isBeatGrid(grid) || grid.beats.length < 4) return target;
  let accented = 0;
  let nearest = 0;
  for (const beat of grid.beats) {
    // At most a few neighboring soundtrack loops can intersect this narrow window.
    const first = Math.max(
      0,
      Math.floor((earliest / FPS - beat.time) / grid.loopSeconds),
    );
    const last = Math.max(
      first,
      Math.ceil((latest / FPS - beat.time) / grid.loopSeconds),
    );
    for (let loop = first; loop <= last; loop++) {
      const frame = Math.round((beat.time + loop * grid.loopSeconds) * FPS);
      if (frame < earliest || frame > latest) continue;
      if (beat.strength >= 0.66) accented = Math.max(accented, frame);
      nearest = Math.max(nearest, frame);
    }
  }
  return accented || nearest || target;
}

type Slot = { row: number; col: number };
const layouts: Record<number, Slot[]> = {
  2: [{ row: 1, col: 0 }],
  3: [
    { row: 1, col: 0 },
    { row: 1, col: 2 },
  ],
  4: [
    { row: 0, col: 0 },
    { row: 1, col: 2 },
    { row: 2, col: 0 },
  ],
  5: [
    { row: 0, col: 0 },
    { row: 0, col: 2 },
    { row: 2, col: 0 },
    { row: 2, col: 2 },
  ],
  6: [
    { row: 0, col: 0 },
    { row: 0, col: 2 },
    { row: 1, col: 2 },
    { row: 2, col: 0 },
    { row: 2, col: 2 },
  ],
  7: [
    { row: 0, col: 0 },
    { row: 0, col: 2 },
    { row: 1, col: 0 },
    { row: 1, col: 2 },
    { row: 2, col: 0 },
    { row: 2, col: 2 },
  ],
  8: [
    { row: 0, col: 0 },
    { row: 0, col: 1 },
    { row: 0, col: 2 },
    { row: 1, col: 0 },
    { row: 1, col: 2 },
    { row: 2, col: 0 },
    { row: 2, col: 2 },
  ],
  9: [
    { row: 0, col: 0 },
    { row: 0, col: 1 },
    { row: 0, col: 2 },
    { row: 1, col: 0 },
    { row: 1, col: 2 },
    { row: 2, col: 0 },
    { row: 2, col: 1 },
    { row: 2, col: 2 },
  ],
};

/** Builds a bounded, aspect-independent photo wall that doesn't extend the project. */
export function planPhotoOutro(
  images: { id: string }[],
  favoriteId: string | undefined,
  width: number,
  height: number,
  endFrame: number,
  grid?: BeatGrid,
): PhotoOutro | undefined {
  if (
    !Number.isSafeInteger(endFrame) ||
    endFrame < 24 ||
    endFrame > MAX_FRAMES ||
    width < 24 ||
    height < 24
  )
    return;
  const ids = [...new Set(images.map((image) => image.id))];
  if (ids.length < 2) return;
  const favorite =
    favoriteId && ids.includes(favoriteId) ? favoriteId : ids.at(-1)!;
  const others = ids.filter((id) => id !== favorite).slice(-8);
  const count = others.length + 1;
  const startFrame = outroStart(endFrame, grid);
  const step = Math.min(
    2,
    Math.floor((endFrame - startFrame - 6) / others.length),
  );
  const gutter = Math.max(2, Math.floor(Math.min(width, height) * 0.011));
  const make = (
    assetId: string,
    index: number,
    left: number,
    top: number,
    right: number,
    bottom: number,
  ) => {
    const x = Math.round(left * width);
    const y = Math.round(top * height);
    return {
      assetId,
      x,
      y,
      width: Math.round(right * width) - x,
      height: Math.round(bottom * height) - y,
      showFrame: startFrame + index * step,
    };
  };
  if (count === 2) {
    return {
      startFrame,
      endFrame,
      tiles: [
        make(favorite, 0, 0.05, 0.11, 0.6, 0.89),
        make(others[0], 1, 0.63, 0.22, 0.95, 0.78),
      ],
    };
  }
  const axes = [0.045, 0.29, 0.71, 0.955];
  const tile = (assetId: string, index: number, row: number, col: number) => {
    // With just three images, use a generous row rather than tiny letterboxes.
    const top = count === 3 ? 0.15 : axes[row] + gutter / height / 2;
    const bottom = count === 3 ? 0.85 : axes[row + 1] - gutter / height / 2;
    return make(
      assetId,
      index,
      axes[col] + gutter / width / 2,
      top,
      axes[col + 1] - gutter / width / 2,
      bottom,
    );
  };
  return {
    startFrame,
    endFrame,
    tiles: [
      tile(favorite, 0, 1, 1),
      ...layouts[count].map(({ row, col }, i) =>
        tile(others[i], i + 1, row, col),
      ),
    ],
  };
}

/** Integer, centered fill crop shared by the browser and the native exporter. */
export function photoCrop(
  sourceWidth: number,
  sourceHeight: number,
  width: number,
  height: number,
) {
  const w = Math.max(
    1,
    Math.min(sourceWidth, Math.round((sourceHeight * width) / height)),
  );
  const h = Math.max(
    1,
    Math.min(sourceHeight, Math.round((sourceWidth * height) / width)),
  );
  return {
    x: Math.floor((sourceWidth - w) / 2),
    y: Math.floor((sourceHeight - h) / 2),
    w,
    h,
  };
}
