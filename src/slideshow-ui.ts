import { mountSlideshowFinishing } from "./slideshow-finishing";
import { type Project, TICKS } from "./core";
import {
  buildSlideshow,
  imageDurations,
  orderedImages,
  toggleImage,
} from "./slideshow";
import { mountExport } from "./export";
import { session } from "./session";
type Context = {
  previousGrid?: HTMLElement | null;
  navigation: HTMLElement;
  refresh: () => void;
  project: Project;
  commit: (p: Project) => void;
  importFiles: (files: File[]) => Promise<void>;
  busy: boolean;
  importing: boolean;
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
let activeProject = "";
let activeStep = 0;
let disposeTabs: (() => void) | undefined;

export function mountSlideshow(parent: Element, ctx: Context) {
  const p = ctx.project,
    settings = p.slideshow!,
    images = p.assets.filter((a) => a.kind === "image");
  disposeTabs?.();
  if (activeProject !== p.id) {
    activeProject = p.id;
    activeStep = 0;
  }
  parent.innerHTML = `<section class="slideshow-step" id="slideshow-step-0" role="tabpanel" aria-labelledby="slideshow-tab-0">
    <p>Choose up to 100 images and an MP3. Click images in the order you want. Unnumbered images follow in filename order (2 before 10). Clicking number N clears numbers 1 through N, including N.</p>
    <div class="slideshow-setup"><div class="slideshow-controls"><label class="file-label">＋ Choose images<input type="file" aria-label="Choose images" multiple accept=".png,.jpg,.jpeg,.avif"></label><label class="file-label slideshow-audio"><span data-audio-state>♫ Soundtrack</span><small data-audio-duration hidden></small><span class="slideshow-audio-track"><strong data-audio-name hidden></strong><span class="slideshow-audio-action" data-audio-action>Choose MP3</span></span><input type="file" aria-label="Choose MP3" accept=".mp3"></label><button data-reset>Reset order</button></div><aside class="slideshow-info" aria-label="Slideshow details"><p data-summary></p><p data-music></p><p>Images fit inside the frame with black bars. Short music repeats; music always stops at the end of the video.</p></aside></div><div class="slideshow-grid" aria-label="Image order"></div>
    </section><section class="slideshow-step" id="slideshow-step-1" role="tabpanel" aria-labelledby="slideshow-tab-1">
    <div class="slideshow-finishing-layout"><div class="slideshow-finishing-preview"><p>Set the pace, compare cuts, and add effects and subtitles.</p></div><div class="slideshow-finishing-settings">
    <section class="slideshow-pacing"><h2>Timing and effects</h2><div class="slideshow-controls"><label>Time per image<select aria-label="Time per image"></select></label><label class="slideshow-beat-toggle"><input type="checkbox" data-beat-sync> Sync to beat</label><label class="slideshow-beat-toggle"><input type="checkbox" data-flash> Drop flashes</label><label class="slideshow-beat-toggle"><input type="checkbox" data-shake> Drop screen shake</label></div><p data-beat-status role="status" hidden></p><p data-impact-status role="status" hidden></p></section>
    <div class="slideshow-finishing-mount"></div><div class="slideshow-captions"></div></div></div>
    </section><section class="slideshow-step slideshow-export" id="slideshow-step-2" role="tabpanel" aria-labelledby="slideshow-tab-2"></section>`;
  const summary = parent.querySelector("[data-summary]")!;
  summary.textContent = `${images.length} / 100 images · ${settings.selected.length} numbered · ${images.length * settings.seconds} seconds`;
  const music = p.assets.find((a) => a.id === settings.musicId);
  const audioCard = parent.querySelector<HTMLElement>(".slideshow-audio")!;
  audioCard.classList.toggle("has-audio", !!music);
  if (music) {
    audioCard.querySelector("[data-audio-state]")!.textContent =
      "✓ Audio selected";
    const name = audioCard.querySelector<HTMLElement>("[data-audio-name]")!;
    name.textContent = music.name;
    name.title = music.name;
    name.hidden = false;
    const duration = audioCard.querySelector<HTMLElement>(
      "[data-audio-duration]",
    )!;
    duration.textContent = `${(music.duration / TICKS).toFixed(2)} seconds · Ready to use`;
    duration.hidden = false;
    audioCard.querySelector("[data-audio-action]")!.textContent = "Replace MP3";
  }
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
  const placeholder = parent.querySelector(".slideshow-grid")!;
  const grid = ctx.previousGrid ?? placeholder;
  if (grid !== placeholder) placeholder.replaceWith(grid);
  const cards = new Map(
    Array.from(grid.querySelectorAll<HTMLElement>(".slideshow-card")).map(
      (card) => [card.dataset.assetId, card],
    ),
  );
  if (!cards.size) grid.replaceChildren();
  const remaining = new Set(images.map((image) => image.id));
  for (const [id, card] of cards) if (!remaining.has(id!)) card.remove();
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
    const existing = cards.get(a.id);
    const card = existing ?? document.createElement("div");
    card.className = "slideshow-card";
    card.dataset.assetId = a.id;
    const button =
      existing?.querySelector<HTMLButtonElement>(".slideshow-image") ??
      document.createElement("button");
    const number = settings.selected.indexOf(a.id) + 1;
    button.className = "slideshow-image";
    button.setAttribute("aria-label", `Order ${a.name}`);
    button.setAttribute("aria-pressed", String(number > 0));
    button.disabled = ctx.busy;
    const image =
      existing?.querySelector("img") ?? document.createElement("img");
    const thumbnailUrl = ctx
      .url(a.id)
      .replace("/api/media?", "/api/thumbnail?");
    const originalUrl = ctx.url(a.id);
    // Preserve a successful fallback across order changes as well as loaded thumbnails.
    image.onerror = () => {
      if (image.getAttribute("src") !== originalUrl) image.src = originalUrl;
    };
    if (
      !ctx.importing &&
      (image.dataset.thumbnailUrl !== thumbnailUrl ||
        (image.complete && !image.naturalWidth))
    ) {
      image.dataset.thumbnailUrl = thumbnailUrl;
      image.src = thumbnailUrl;
    }
    image.alt = a.name;
    image.loading = "lazy";
    const badge =
      existing?.querySelector(".order-badge") ?? document.createElement("span");
    badge.className = number ? "order-badge selected" : "order-badge";
    badge.textContent = number
      ? String(number)
      : `Next ${order.findIndex((v) => v.id === a.id) + 1}`;
    button.append(image, badge);
    button.onclick = () => ctx.commit(toggleImage(p, a.id));
    const caption =
      existing?.querySelector("small") ?? document.createElement("small");
    caption.textContent = a.name;
    const remove =
      existing?.querySelector<HTMLButtonElement>(
        ":scope > button:not(.slideshow-image)",
      ) ?? document.createElement("button");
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
  const finish = parent.querySelector(".slideshow-finishing-mount")!;
  mountSlideshowFinishing(finish, ctx);
  for (const control of [select, reset, ...Array.from(inputs)])
    control.disabled = ctx.busy;
  const exportPanel = parent.querySelector(".slideshow-export")!;
  const captionPanel = parent.querySelector(".slideshow-captions")!;
  ctx.mountCaptions(captionPanel);
  for (const row of Array.from(
    captionPanel.querySelectorAll(".caption-options"),
  )) {
    const actions = document.createElement("div");
    actions.className = "slideshow-caption-actions";
    for (const button of Array.from(row.querySelectorAll(":scope > button")))
      actions.append(button);
    if (actions.childElementCount) row.append(actions);
  }
  mountExport(exportPanel, p, ctx.api, ctx.chooseFolder, ctx.url, {
    ready: images.length > 0 && !!music && !ctx.busy,
    showPreview: !ctx.importing,
    startLabel: "Go — choose output folder and export",
  });
  exportPanel.querySelector(":scope > h1")?.remove();
  const navigation = ctx.navigation;
  navigation.setAttribute("role", "tablist");
  const panels = Array.from(
    parent.querySelectorAll<HTMLElement>(".slideshow-step"),
  );
  const tabs = ["Import and sort", "Finishing", "Export"].map(
    (label, index) => {
      const tab = document.createElement("button");
      tab.textContent = label;
      tab.id = `slideshow-tab-${index}`;
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-controls", panels[index].id);
      navigation.append(tab);
      tab.onclick = () => selectStep(index, true);
      tab.onkeydown = (event) => {
        let next = index;
        if (event.key === "ArrowRight") next = (index + 1) % 3;
        else if (event.key === "ArrowLeft") next = (index + 2) % 3;
        else if (event.key === "Home") next = 0;
        else if (event.key === "End") next = 2;
        else return;
        event.preventDefault();
        selectStep(next, true);
        tabs[next].focus();
      };
      return tab;
    },
  );
  const indicator = document.createElement("span");
  indicator.className = "tab-indicator";
  indicator.setAttribute("aria-hidden", "true");
  navigation.append(indicator);
  function positionIndicator(previous?: DOMRect) {
    const bounds = tabs[activeStep].getBoundingClientRect();
    const navBounds = navigation.getBoundingClientRect();
    indicator.style.left = `${bounds.left - navBounds.left}px`;
    indicator.style.width = `${bounds.width}px`;
    indicator.style.height = `${bounds.height}px`;
    if (previous && !matchMedia("(prefers-reduced-motion: reduce)").matches)
      indicator.animate(
        [
          {
            transform: `translateX(${previous.left - bounds.left}px) scaleX(${previous.width / bounds.width})`,
          },
          { transform: "translateX(0) scaleX(1)" },
        ],
        { duration: 280, easing: "cubic-bezier(.22,1,.36,1)" },
      );
  }
  const preview = exportPanel.querySelector<HTMLElement>(".export-preview")!;
  const exportGrid = exportPanel.querySelector(".export-grid")!;
  const finishingPreview = parent.querySelector(
    ".slideshow-finishing-preview",
  )!;
  function selectStep(index: number, animate = false) {
    const previous = animate
      ? tabs[activeStep].getBoundingClientRect()
      : undefined;
    if (index !== activeStep) session.playing = false;
    activeStep = index;
    if (index === 1) finishingPreview.append(preview);
    else if (index === 2) exportGrid.prepend(preview);
    panels.forEach((panel, i) => {
      panel.hidden = i !== index;
    });
    tabs.forEach((tab, i) => {
      tab.classList.toggle("active", i === index);
      tab.setAttribute("aria-selected", String(i === index));
      tab.tabIndex = i === index ? 0 : -1;
    });
    positionIndicator(previous);
  }
  selectStep(activeStep);
  const resize = new ResizeObserver(() => {
    if (!navigation.isConnected) resize.disconnect();
    else positionIndicator();
  });
  resize.observe(navigation);
  // Keep the editor's global playback shortcut from starting a hidden preview.
  const shell = parent.parentElement!;
  const guardPlayback = (event: KeyboardEvent) => {
    if (
      !navigation.isConnected ||
      event.code !== "Space" ||
      document.querySelector("dialog[open]")
    )
      return;
    const target = event.target as HTMLElement;
    if (target.closest('[role="tab"]')) {
      event.stopPropagation();
    } else if (
      activeStep === 0 &&
      !target.matches("input,textarea,select,[contenteditable=true]")
    ) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  shell.addEventListener("keydown", guardPlayback);
  disposeTabs = () => {
    resize.disconnect();
    shell.removeEventListener("keydown", guardPlayback);
  };
}
