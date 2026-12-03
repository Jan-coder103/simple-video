import {
  captionPages,
  captionSrt,
  DEFAULT_CAPTION_STYLE,
  isCaptions,
  type Captions,
  type CaptionSource,
  type CaptionStyle,
} from "./captions";
import { projectDuration, TICKS, type Project } from "./core";
type CaptionOptions = {
  source: CaptionSource;
  language: "auto" | "de" | "en";
};
type Context = {
  pending: boolean;
  status: string;
  busy?: boolean;
  generate: (options: CaptionOptions) => void;
  cancel: () => void;
  commit: (captions?: Captions) => void;
};
let selectedProject = "",
  pageIndex = 0;
let savedSource: CaptionSource = "clips";
let savedLanguage: CaptionOptions["language"] = "auto";

export function mountCaptions(parent: Element, p: Project, state: Context) {
  const panel = document.createElement("section");
  panel.className = "caption-panel";
  panel.innerHTML = `<h2>Automatic subtitles</h2>
  <div class="caption-options">
    <label>Subtitle audio source<select aria-label="Subtitle audio source"></select></label>
    <label>Subtitle language<select aria-label="Subtitle language">
      <option value="auto">Auto-detect</option><option value="de">German</option><option value="en">English</option>
    </select></label>
    <button data-generate-captions>Generate subtitles</button><button data-cancel-captions hidden>Cancel transcription</button>
  </div>
  <p>Speech is processed locally with Whisper tiny. The first run downloads the model (about 75 MiB). Song lyrics may not transcribe accurately.</p>
  <p data-caption-status role="status"></p>
  <div class="caption-options">
    <label>Subtitle size (% of video height)<input aria-label="Subtitle size" type="number" min="2" max="10" step=".5"></label>
    <label>Subtitle position<select aria-label="Subtitle position"><option value="bottom">Bottom</option><option value="center">Center</option><option value="top">Top</option></select></label>
    <label>Subtitle animation<select aria-label="Subtitle animation"><option value="highlight">Highlight current word</option><option value="typewriter">Typewriter</option></select></label>
    <button data-srt>Download SRT</button><button data-clear-captions>Remove subtitles</button>
  </div>
  <div data-caption-review></div>`;
  parent.append(panel);
  const source = panel.querySelector<HTMLSelectElement>(
    '[aria-label="Subtitle audio source"]',
  )!;
  const language = panel.querySelector<HTMLSelectElement>(
    '[aria-label="Subtitle language"]',
  )!;
  const size = panel.querySelector<HTMLInputElement>(
    '[aria-label="Subtitle size"]',
  )!;
  const position = panel.querySelector<HTMLSelectElement>(
    '[aria-label="Subtitle position"]',
  )!;
  const animation = panel.querySelector<HTMLSelectElement>(
    '[aria-label="Subtitle animation"]',
  )!;
  const generate = panel.querySelector<HTMLButtonElement>(
    "[data-generate-captions]",
  )!;
  const cancel = panel.querySelector<HTMLButtonElement>(
    "[data-cancel-captions]",
  )!;
  const srt = panel.querySelector<HTMLButtonElement>("[data-srt]")!;
  const clear = panel.querySelector<HTMLButtonElement>(
    "[data-clear-captions]",
  )!;
  const hasClips = p.tracks.some((track) =>
    track.some(
      (c) =>
        !c.muted &&
        c.volume > 0 &&
        p.assets.some((a) => a.id === c.assetId && a.audio),
    ),
  );
  const hasMusic = !!p.music && !p.music.muted && p.music.volume > 0;
  if (selectedProject !== p.id) {
    selectedProject = p.id;
    pageIndex = 0;
    reviewIsOpen = false;
    savedSource =
      p.captions?.source ??
      (p.slideshow || (!hasClips && hasMusic) ? "music" : "clips");
    savedLanguage = "auto";
  }
  if (!p.slideshow) source.add(new Option("Audio from video clips", "clips"));
  source.add(new Option("Soundtrack / background audio", "music"));
  source.value = p.slideshow ? "music" : savedSource;
  source.disabled = !!p.slideshow || state.pending;
  language.value = savedLanguage;
  language.disabled = state.pending;
  const captions = p.captions;
  const style = captions?.style ?? DEFAULT_CAPTION_STYLE;
  size.value = String(style.size);
  position.value = style.position;
  animation.value = style.animation;
  const updateStyle = (patch: Partial<CaptionStyle>) =>
    state.commit({
      source: captions?.source ?? (source.value as CaptionSource),
      words: captions?.words ?? [],
      style: { ...style, ...patch },
    });
  size.onchange = () => {
    if (size.value && size.validity.valid)
      updateStyle({ size: Number(size.value) });
    else size.value = String(style.size);
  };
  position.onchange = () =>
    updateStyle({ position: position.value as CaptionStyle["position"] });
  animation.onchange = () =>
    updateStyle({ animation: animation.value as CaptionStyle["animation"] });
  for (const control of [size, position, animation])
    control.disabled = state.pending;
  const updateButton = () => {
    generate.disabled =
      state.pending ||
      !!state.busy ||
      !(source.value === "music" ? hasMusic : hasClips);
  };
  source.onchange = () => {
    savedSource = source.value as CaptionSource;
    updateButton();
  };
  language.onchange = () => {
    savedLanguage = language.value as CaptionOptions["language"];
  };
  updateButton();
  generate.onclick = () => {
    if (
      captions?.words.length &&
      !window.confirm("Replace the current subtitles with a new transcription?")
    )
      return;
    pageIndex = 0;
    state.generate({
      source: source.value as CaptionSource,
      language: savedLanguage,
    });
  };
  cancel.hidden = !state.pending;
  cancel.onclick = state.cancel;
  panel.querySelector("[data-caption-status]")!.textContent =
    state.status ||
    (state.pending ? "Preparing audio and transcribing locally…" : "");
  const pages = captions
    ? captionPages(
        captions,
        p.width,
        p.height,
        (projectDuration(p) * 1000) / TICKS,
      )
    : [];
  srt.disabled = !pages.length || state.pending;
  clear.disabled = !captions?.words.length || state.pending;
  clear.onclick = () => state.commit({ ...captions!, words: [] });
  srt.onclick = () => {
    const link = document.createElement("a");
    const url = URL.createObjectURL(
      new Blob([captionSrt(pages)], {
        type: "application/x-subrip;charset=utf-8",
      }),
    );
    link.href = url;
    link.download = p.name + ".srt";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const review = panel.querySelector("[data-caption-review]")!;
  if (!pages.length || !captions) return;
  const batchSize = 12;
  const pageCount = Math.ceil(pages.length / batchSize);
  const renderReview = () => {
    pageIndex = Math.min(pageIndex, pageCount - 1);
    review.replaceChildren();
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = `Review subtitle text (${pages.length} ${pages.length === 1 ? "line" : "lines"})`;
    details.append(summary);
    const nav = document.createElement("div");
    nav.className = "caption-options";
    nav.append(`Page ${pageIndex + 1} of ${pageCount}`);
    for (const [label, delta] of [
      ["Previous", -1],
      ["Next", 1],
    ] as const) {
      const button = document.createElement("button");
      button.textContent = label;
      button.disabled = pageIndex + delta < 0 || pageIndex + delta >= pageCount;
      button.onclick = () => {
        pageIndex += delta;
        renderReview();
      };
      nav.append(button);
    }
    details.append(nav);
    for (const line of pages.slice(
      pageIndex * batchSize,
      (pageIndex + 1) * batchSize,
    )) {
      const label = document.createElement("label");
      label.textContent = (line.start / 1000).toFixed(2) + " s";
      const field = document.createElement("input");
      field.value = line.words.map((part) => part.text).join(" ");
      field.setAttribute("aria-label", "Subtitle text at " + label.textContent);
      field.maxLength = 480;
      field.disabled = state.pending;
      field.onchange = () => {
        const index = captions.words.indexOf(line.words[0]);
        const end = line.words.at(-1)!.end;
        const text = field.value
          .replace(/[\x00-\x1f\x7f]/g, " ")
          .trim()
          .split(/\s+/u)
          .filter(Boolean);
        const point = (i: number) =>
          line.start + Math.floor(((end - line.start) * i) / text.length);
        const words = text
          .map((word, i) => ({
            text: word.slice(0, 96),
            start:
              text.length === line.words.length
                ? line.words[i].start
                : point(i),
            end:
              text.length === line.words.length
                ? line.words[i].end
                : point(i + 1),
          }))
          .filter((word) => word.end > word.start);
        const next = {
          ...captions,
          words: [
            ...captions.words.slice(0, index),
            ...words,
            ...captions.words.slice(index + line.words.length),
          ],
        };
        if (isCaptions(next)) {
          state.commit(next);
        }
      };
      label.append(field);
      details.append(label);
    }
    details.open = reviewIsOpen;
    details.ontoggle = () => {
      reviewIsOpen = details.open;
    };
    review.append(details);
  };
  renderReview();
}
let reviewIsOpen = false;
