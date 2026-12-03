import { mountSlideshowFinishing } from "./slideshow-finishing";
import { type Project, TICKS } from "./core";
import {
  buildSlideshow,
  imageDurations,
  orderedImages,
  toggleImage,
} from "./slideshow";
import { mountExport } from "./export";
type Context = {
  refresh: () => void;
  project: Project;
  commit: (p: Project) => void;
  importFiles: (files: File[]) => Promise<void>;
  busy: boolean;
  analyzing?: "beatSync" | "flash" | "shake";
  setSlideshowOption: (
    option: "beatSync" | "flash" | "shake",
    enabled: boolean,
  ) => Promise<void>;
  api: (endpoint: string, body?: unknown, query?: string) => Promise<any>;
  chooseFolder: () => Promise<string | null>;
  url: (id: string) => string;
  mountCaptions: (parent: Element) => void;
};
export function mountSlideshow(parent: Element, ctx: Context) {
  const p = ctx.project,
    settings = p.slideshow!,
    images = p.assets.filter((a) => a.kind === "image");
  parent.innerHTML = `<h1>Images to video edit</h1><p>Choose up to 100 images and an MP3. Click images in the order you want. Unnumbered images follow in filename order (2 before 10). Clicking number N clears numbers 1 through N, including N.</p><div class="slideshow-controls"><label class="file-label">＋ Choose images<input type="file" aria-label="Choose images" multiple accept=".png,.jpg,.jpeg,.avif"></label><label class="file-label">♫ Choose MP3<input type="file" aria-label="Choose MP3" accept=".mp3"></label><label>Time per image<select aria-label="Time per image"></select></label><label class="slideshow-beat-toggle"><input type="checkbox" data-beat-sync> Sync to beat</label><label class="slideshow-beat-toggle"><input type="checkbox" data-flash> Drop flashes</label><label class="slideshow-beat-toggle"><input type="checkbox" data-shake> Drop screen shake</label><button data-reset>Reset order</button></div><p data-beat-status role="status" hidden></p><p data-impact-status role="status" hidden></p><p data-summary></p><p data-music></p><p>Images fit inside the frame with black bars. Short music repeats; music always stops at the end of the video.</p><div class="slideshow-grid" aria-label="Image order"></div><div class="slideshow-export"></div>`;
  const summary = parent.querySelector("[data-summary]")!;
  summary.textContent = `${images.length} / 100 images · ${settings.selected.length} numbered · ${images.length * settings.seconds} seconds`;
  const music = p.assets.find((a) => a.id === settings.musicId);
  parent.querySelector("[data-music]")!.textContent = music
    ? `Music: ${music.name} · ${(music.duration / TICKS).toFixed(2)} seconds`
    : "Choose an MP3 before exporting.";
  const beatSync = parent.querySelector<HTMLInputElement>("[data-beat-sync]")!;
  beatSync.checked = !!settings.beatSync || ctx.analyzing === "beatSync";
  beatSync.disabled = ctx.busy || (!music && !settings.beatSync);
  beatSync.onchange = () =>
    void ctx.setSlideshowOption("beatSync", beatSync.checked);
  for (const effect of ["flash", "shake"] as const) {
    const control = parent.querySelector<HTMLInputElement>(`[data-${effect}]`)!;
    control.checked = !!settings[effect] || ctx.analyzing === effect;
    control.disabled = ctx.busy || (!music && !settings[effect]);
    control.onchange = () =>
      void ctx.setSlideshowOption(effect, control.checked);
  }
  const impactStatus = parent.querySelector<HTMLElement>(
    "[data-impact-status]",
  )!;
  const hits = p.impactEffects?.frames.length ?? 0;
  impactStatus.textContent =
    ctx.analyzing && ctx.analyzing !== "beatSync"
      ? "Analyzing music for drops…"
      : settings.flash || settings.shake
        ? hits
          ? `${hits} music ${hits === 1 ? "accent" : "accents"} in the video.${settings.flash ? " Flashes briefly brighten the picture." : ""}`
          : "No strong music accents in this video."
        : "";
  impactStatus.hidden = !impactStatus.textContent;
  const beatStatus = parent.querySelector("[data-beat-status]")!;
  beatStatus.textContent =
    ctx.analyzing === "beatSync"
      ? "Analyzing music…"
      : settings.beatSync
        ? (settings.beatGrid?.beats.length ?? 0) >= 4
          ? "Beat sync on. The time preset sets the approximate pace."
          : "No reliable beat grid available. Using the fixed time preset."
        : "";
  (beatStatus as HTMLElement).hidden = !beatStatus.textContent;
  const select = parent.querySelector<HTMLSelectElement>("select")!;
  for (const seconds of imageDurations)
    select.add(
      new Option(
        `${seconds} ${seconds === 1 ? "second" : "seconds"}`,
        String(seconds),
        false,
        seconds === settings.seconds,
      ),
    );
  select.onchange = () =>
    ctx.commit(
      buildSlideshow({
        ...p,
        slideshow: { ...settings, seconds: Number(select.value) },
      }),
    );
  const reset = parent.querySelector<HTMLButtonElement>("[data-reset]")!;
  reset.onclick = () =>
    ctx.commit(
      buildSlideshow({ ...p, slideshow: { ...settings, selected: [] } }),
    );
  const inputs =
    parent.querySelectorAll<HTMLInputElement>('input[type="file"]');
  inputs[0].onchange = () =>
    void ctx.importFiles(Array.from(inputs[0].files ?? []));
  inputs[1].onchange = () =>
    void ctx.importFiles(Array.from(inputs[1].files ?? []));
  const grid = parent.querySelector(".slideshow-grid")!;
  // Keep the grid stable in filename order; only the badges change on selection.
  const sorted = [...images].sort(
    (a, b) =>
      a.name.localeCompare(b.name, "en", {
        numeric: true,
        sensitivity: "base",
      }) || a.id.localeCompare(b.id),
  );
  const order = orderedImages(p);
  for (const a of sorted) {
    const card = document.createElement("div");
    card.className = "slideshow-card";
    const button = document.createElement("button");
    const number = settings.selected.indexOf(a.id) + 1;
    button.className = "slideshow-image";
    button.setAttribute("aria-label", `Order ${a.name}`);
    button.setAttribute("aria-pressed", String(number > 0));
    button.disabled = ctx.busy;
    const image = document.createElement("img");
    image.src = ctx.url(a.id);
    image.alt = a.name;
    image.loading = "lazy";
    const badge = document.createElement("span");
    badge.className = number ? "order-badge selected" : "order-badge";
    badge.textContent = number
      ? String(number)
      : `Next ${order.findIndex((v) => v.id === a.id) + 1}`;
    button.append(image, badge);
    button.onclick = () => ctx.commit(toggleImage(p, a.id));
    const caption = document.createElement("small");
    caption.textContent = a.name;
    const remove = document.createElement("button");
    remove.textContent = "Remove";
    remove.setAttribute("aria-label", `Remove ${a.name}`);
    remove.disabled = ctx.busy;
    remove.onclick = () =>
      ctx.commit(
        buildSlideshow({
          ...p,
          assets: p.assets.filter((v) => v.id !== a.id),
          slideshow: {
            ...settings,
            selected: settings.selected.filter((id) => id !== a.id),
            featuredPhotoId:
              settings.featuredPhotoId === a.id
                ? undefined
                : settings.featuredPhotoId,
          },
        }),
      );
    card.append(button, caption, remove);
    grid.append(card);
  }
  if (!images.length)
    grid.textContent = "Drop images here, or use Choose images.";
  const finish = document.createElement("div");
  grid.after(finish);
  mountSlideshowFinishing(finish, ctx);
  for (const control of [select, reset, ...Array.from(inputs)])
    control.disabled = ctx.busy;
  const exportPanel = parent.querySelector(".slideshow-export")!;
  const captionPanel = document.createElement("div");
  captionPanel.className = "slideshow-captions";
  exportPanel.before(captionPanel);
  ctx.mountCaptions(captionPanel);
  mountExport(exportPanel, p, ctx.api, ctx.chooseFolder, ctx.url, {
    ready: images.length > 0 && !!music && !ctx.busy,
    startLabel: "Go — choose output folder and export",
  });
}
