import { projectDuration, TICKS, type Project } from "./core";
import { mountPreview } from "./preview";
import { session } from "./session";
import { buildSlideshow, orderedImages } from "./slideshow";
import { isBeatGrid, type BeatGrid, type CutVariant } from "./slideshow-beats";

const styles: { id: CutVariant; label: string; description: string }[] = [
  {
    id: "calm",
    label: "Calm",
    description:
      "Steadier holds. Nudges cuts to beats close to the chosen pace.",
  },
  {
    id: "dynamic",
    label: "Dynamic",
    description: "More variation in hold length to follow nearby beats.",
  },
  {
    id: "strong",
    label: "Strong beats",
    description:
      "Moves cuts only to prominent accents. Otherwise it keeps the fixed timing.",
  },
];

type FinishContext = {
  project: Project;
  busy: boolean;
  commit: (next: Project) => void;
  refresh: () => void;
  url: (assetId: string) => string;
  api: (route: string, body?: unknown, query?: string) => Promise<any>;
};

export function mountSlideshowFinishing(parent: Element, ctx: FinishContext) {
  const p = ctx.project,
    settings = p.slideshow!;
  const images = orderedImages(p);
  const photoGrid = document.createElement("section");
  photoGrid.className = "slideshow-finishing";
  photoGrid.setAttribute("aria-label", "Slideshow finishing");
  photoGrid.innerHTML = `<div class="slideshow-controls">
      <button data-compare-cuts>Compare cuts</button>
      <label class="slideshow-beat-toggle"><input type="checkbox" data-photo-outro> Photo grid outro</label>
      <label data-featured-label>Featured photo<select aria-label="Featured photo"></select></label>
    </div><p data-finishing-status role="status" hidden></p>`;
  parent.append(photoGrid);
  const label = photoGrid.querySelector<HTMLElement>("[data-featured-label]")!;
  const featured = photoGrid.querySelector<HTMLSelectElement>(
    '[aria-label="Featured photo"]',
  )!;
  const outro =
    photoGrid.querySelector<HTMLInputElement>("[data-photo-outro]")!;
  const compare = photoGrid.querySelector<HTMLButtonElement>(
    "[data-compare-cuts]",
  )!;
  const status = photoGrid.querySelector<HTMLElement>(
    "[data-finishing-status]",
  )!;
  const active = styles.find(
    (style) => style.id === settings.cutVariant && settings.beatSync,
  );
  const details = [
    active ? `Cut style: ${active.label}.` : "",
    p.photoOutro
      ? `Photo grid: ${p.photoOutro.tiles.length} photos from ${(p.photoOutro.startFrame / 30).toFixed(2)} s.`
      : "",
    settings.photoGrid && !p.photoOutro
      ? "Add at least two photos to use the grid."
      : "",
  ].filter(Boolean);
  status.textContent = details.join(" ");
  status.hidden = !details.length;
  compare.disabled = ctx.busy || images.length < 2;
  outro.checked = !!settings.photoGrid;
  outro.disabled = ctx.busy || (images.length < 2 && !settings.photoGrid);
  featured.disabled = ctx.busy;
  label.hidden = !settings.photoGrid || images.length < 2;
  featured.add(new Option("Automatic (last photo)", ""));
  for (const { id, name } of images) featured.add(new Option(name, id));
  featured.value = settings.featuredPhotoId ?? "";
  featured.onchange = () =>
    ctx.commit(
      buildSlideshow({
        ...p,
        slideshow: {
          ...settings,
          featuredPhotoId: featured.value || undefined,
        },
      }),
    );

  let inFlight: Promise<BeatGrid | undefined> | undefined;
  const getBeatGrid = () => {
    if (settings.beatGrid || !settings.musicId)
      return Promise.resolve(settings.beatGrid);
    if (!inFlight) {
      inFlight = (async () => {
        await ctx.api("save", p);
        const value = await ctx.api(
          "slideshow-beats",
          undefined,
          "asset=" + encodeURIComponent(settings.musicId!),
        );
        return isBeatGrid(value) ? value : undefined;
      })()
        .catch(() => undefined)
        .finally(() => {
          inFlight = undefined;
        });
    }
    return inFlight;
  };
  outro.onchange = async () => {
    const checked = outro.checked;
    let grid = settings.beatGrid;
    if (checked && settings.musicId && !grid) {
      outro.disabled = true;
      status.hidden = false;
      status.textContent = "Analyzing the soundtrack for the outro…";
      grid = await getBeatGrid();
    }
    if (!photoGrid.isConnected) return;
    ctx.commit(
      buildSlideshow({
        ...p,
        slideshow: { ...settings, photoGrid: checked, beatGrid: grid },
      }),
    );
  };

  compare.onclick = async () => {
    const dialog = document.createElement("dialog");
    dialog.className = "cut-comparison";
    dialog.setAttribute("aria-label", "Compare cuts");
    dialog.innerHTML = `<h2>Compare cuts</h2>
      <p data-comparison-window></p>
      <div class="slideshow-controls" role="group" aria-label="Cut styles"></div>
      <p data-comparison-description></p>
      <p data-comparison-status role="status">Analyzing the soundtrack…</p>
      <div data-comparison-preview></div>
      <div class="slideshow-controls">
        <button data-apply-style disabled>Apply this cut style</button>
        <button data-close-comparison>Close without applying</button>
      </div>`;
    photoGrid.append(dialog);
    dialog.showModal();
    const before = session.playhead;
    session.playing = false;
    const total = projectDuration(p);
    const step = TICKS / 30;
    const from = Math.max(
      0,
      Math.min(Math.floor(before / step) * step, total - 10 * TICKS),
    );
    const to = Math.min(total, from + 10 * TICKS);
    dialog.querySelector("[data-comparison-window]")!.textContent =
      `Same excerpt in every style: ${(from / TICKS).toFixed(2)}–${(to / TICKS).toFixed(2)} s. Nothing is saved until you apply a style.`;
    let applied = false;
    const restoreTransport = () => {
      session.playing = false;
      session.playhead = before;
    };
    dialog.onclose = () => {
      dialog.remove();
      if (!applied) {
        restoreTransport();
        if (photoGrid.isConnected) ctx.refresh();
      }
    };
    dialog.querySelector<HTMLButtonElement>(
      "[data-close-comparison]",
    )!.onclick = () => dialog.close();
    const beatGrid = await getBeatGrid();
    if (!dialog.open || !dialog.isConnected) return;
    const analysisStatus = dialog.querySelector<HTMLElement>(
      "[data-comparison-status]",
    )!;
    const allowApply = (beatGrid?.beats.length ?? 0) >= 4;
    analysisStatus.textContent = allowApply
      ? ""
      : settings.musicId
        ? "No reliable beat grid found. All styles use the fixed timing."
        : "Add a soundtrack to compare beat-based cuts. You can still preview the fixed timing.";
    analysisStatus.hidden = allowApply;
    const group = dialog.querySelector("[aria-label='Cut styles']")!;
    const preview = dialog.querySelector("[data-comparison-preview]")!;
    const apply =
      dialog.querySelector<HTMLButtonElement>("[data-apply-style]")!;
    let selected = active?.id ?? "calm";
    const controls = styles.map((style) => {
      const button = document.createElement("button");
      button.textContent = style.label;
      button.dataset.style = style.id;
      button.onclick = () => showPreview(style.id);
      group.append(button);
      return button;
    });
    function variantProject(variant: CutVariant) {
      return buildSlideshow({
        ...p,
        slideshow: {
          ...settings,
          beatSync: true,
          beatGrid,
          cutVariant: variant,
        },
      });
    }
    function showPreview(variant: CutVariant) {
      selected = variant;
      session.playhead = from;
      for (const button of controls)
        button.setAttribute(
          "aria-pressed",
          String(button.dataset.style === selected),
        );
      dialog.querySelector("[data-comparison-description]")!.textContent =
        styles.find((style) => style.id === selected)!.description;
      mountPreview(preview, variantProject(selected), ctx.url, {
        range: { from, to },
      });
    }
    apply.disabled = !allowApply;
    apply.onclick = () => {
      applied = true;
      restoreTransport();
      dialog.close();
      ctx.commit(variantProject(selected));
    };
    showPreview(selected);
  };
}
