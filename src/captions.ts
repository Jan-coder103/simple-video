export type CaptionWord = { text: string; start: number; end: number }; // milliseconds on the project timeline
export type CaptionStyle = {
  size: number; // percent of output height
  position: "top" | "center" | "bottom";
  animation: "highlight" | "typewriter";
};
export type CaptionSource = "clips" | "music";
export type Captions = {
  source: CaptionSource;
  style: CaptionStyle;
  words: CaptionWord[];
};
export const DEFAULT_CAPTION_STYLE: CaptionStyle = {
  size: 5.5,
  position: "bottom",
  animation: "highlight",
};
export const MAX_CAPTION_MS = 30 * 60 * 1000;
export const MAX_CAPTION_WORDS = 12_000;
export const CAPTION_FONT = "DejaVu Sans";
export const CAPTION_HIGHLIGHT = "#ffe16a";
const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
export const glyphs = (text: string) =>
  Array.from(segmenter.segment(text), (part) => part.segment);

export function isCaptions(input: unknown): input is Captions {
  if (!input || typeof input !== "object") return false;
  const { source, style, words } = input as Captions;
  return (
    (source === "clips" || source === "music") &&
    !!style &&
    Number.isFinite(style.size) &&
    style.size >= 2 &&
    style.size <= 10 &&
    ["top", "center", "bottom"].includes(style.position) &&
    ["highlight", "typewriter"].includes(style.animation) &&
    Array.isArray(words) &&
    words.length <= MAX_CAPTION_WORDS &&
    words.every(
      (word, i) =>
        !!word &&
        typeof word.text === "string" &&
        word.text.length > 0 &&
        word.text.length <= 96 &&
        word.text.trim() === word.text &&
        !/[\x00-\x1f\x7f]/.test(word.text) &&
        Number.isInteger(word.start) &&
        Number.isInteger(word.end) &&
        word.start >= 0 &&
        word.end > word.start &&
        word.end <= MAX_CAPTION_MS &&
        (!i || word.start >= words[i - 1].end),
    )
  );
}

export type CaptionPage = {
  words: CaptionWord[];
  start: number;
  end: number;
  size: number;
};
export function captionPages(
  captions: Captions,
  width: number,
  height: number,
  durationMs: number,
) {
  const size = Math.max(1, Math.round((height * captions.style.size) / 100));
  const result: CaptionPage[] = [];
  let buffer: CaptionWord[] = [],
    length = 0;
  const flush = () => {
    if (!buffer.length) return;
    result.push({
      words: buffer,
      start: buffer[0].start,
      end: Math.min(durationMs, buffer.at(-1)!.end + 120),
      size: Math.max(
        1,
        Math.min(size, Math.floor((width * 0.88) / (0.76 * length))),
      ),
    });
    buffer = [];
    length = 0;
  };
  for (const word of captions.words) {
    if (word.start >= durationMs) break;
    const len = glyphs(word.text).length;
    const prior = buffer.at(-1);
    if (
      prior &&
      (buffer.length === 5 ||
        word.start - prior.end > 430 ||
        word.end - buffer[0].start > 2900 ||
        (length + 1 + len) * size * 0.76 > width * 0.88 ||
        /[.!?…]$/u.test(prior.text))
    )
      flush();
    length += (buffer.length ? 1 : 0) + len;
    buffer.push(word);
  }
  flush();
  result.forEach((page, i) => {
    if (result[i + 1]) page.end = Math.min(page.end, result[i + 1].start);
  });
  return result;
}

export function captionPageAt(pages: CaptionPage[], ms: number) {
  let left = 0,
    right = pages.length;
  while (left < right) {
    const mid = (left + right) >> 1;
    if (pages[mid].start <= ms) left = mid + 1;
    else right = mid;
  }
  const page = pages[left - 1];
  return page && ms < page.end ? page : undefined;
}

export function captionState(
  page: CaptionPage,
  animation: CaptionStyle["animation"],
  ms: number,
) {
  const pieces = page.words.map((word) => ({
    text: word.text,
    active: ms >= word.start && ms < word.end,
  }));
  if (animation === "highlight") return pieces;
  return pieces.map((piece, i) => {
    const word = page.words[i],
      chars = glyphs(word.text);
    const count =
      ms < word.start
        ? 0
        : Math.min(
            chars.length,
            1 +
              Math.floor(
                (chars.length * (ms - word.start)) / (word.end - word.start),
              ),
          );
    return { text: chars.slice(0, count).join(""), active: false };
  });
}
export function captionY(
  position: CaptionStyle["position"],
  height: number,
  size: number,
) {
  const margin = Math.round(height * 0.07);
  return position === "top"
    ? margin + size / 2
    : position === "bottom"
      ? height - margin - size / 2
      : height / 2;
}

export function captionSrt(pages: CaptionPage[]) {
  const ts = (ms: number) => {
    ms = Math.round(ms);
    return (
      [
        Math.floor(ms / 3600000),
        Math.floor(ms / 60000) % 60,
        Math.floor(ms / 1000) % 60,
      ]
        .map((n) => String(n).padStart(2, "0"))
        .join(":") +
      "," +
      String(ms % 1000).padStart(3, "0")
    );
  };
  return pages
    .map(
      (p, i) =>
        `${i + 1}\n${ts(p.start)} --> ${ts(p.end)}\n${p.words.map((w) => w.text).join(" ")}\n`,
    )
    .join("\n");
}
