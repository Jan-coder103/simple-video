import { type Clip, type Project, updateClip, TICKS } from "./core";
import { session } from "./session";
export type Corner = "nw" | "ne" | "sw" | "se";
type Rect = Clip["crop"];
export function resizeCrop(
  r: Rect,
  corner: Corner,
  dx: number,
  dy: number,
  minW = 0.01,
  minH = 0.01,
): Rect {
  let left = r.x,
    right = r.x + r.w,
    top = r.y,
    bottom = r.y + r.h;
  if (corner.includes("w"))
    left = Math.max(0, Math.min(right - minW, left + dx));
  else right = Math.min(1, Math.max(left + minW, right + dx));
  if (corner.includes("n"))
    top = Math.max(0, Math.min(bottom - minH, top + dy));
  else bottom = Math.min(1, Math.max(top + minH, bottom + dy));
  return { x: left, y: top, w: right - left, h: bottom - top };
}
export function moveCrop(r: Rect, dx: number, dy: number): Rect {
  return {
    ...r,
    x: Math.max(0, Math.min(1 - r.w, r.x + dx)),
    y: Math.max(0, Math.min(1 - r.h, r.y + dy)),
  };
}
export function cropDialog(
  c: Clip,
  ctx: {
    project: () => Project;
    url: (id: string) => string;
    commit: (p: Project) => void;
  },
) {
  session.playing = false;
  const asset = ctx.project().assets.find((a) => a.id === c.assetId)!,
    d = document.createElement("dialog");
  d.className = "crop-dialog";
  d.setAttribute("aria-label", "Crop clip");
  d.innerHTML =
    '<div class="crop-header"><div><h2>Crop your clip</h2><p>Drag any corner to resize. Drag inside the frame to reposition.</p></div><button aria-label="Close crop editor" class="crop-close">×</button></div><div class="crop-body"><div class="crop-canvas-area"><div class="crop-surface"><svg class="crop-shade" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true"><path fill-rule="evenodd"/></svg><div class="crop-selection" role="group" aria-label="Crop selection" tabindex="0"><div class="crop-thirds" aria-hidden="true"></div></div></div></div><aside class="crop-settings"><h3>Frame</h3><p class="crop-dimensions"></p><div class="crop-fields"></div><button class="crop-reset">Reset to full frame</button><p class="crop-help">Use arrow keys on a corner for precise resizing. Shift moves 10 pixels.</p><p role="alert" class="crop-error"></p></aside></div><div class="crop-footer"><span>Original media stays untouched.</span><div><button class="crop-cancel">Cancel</button><button class="crop-apply">Apply</button></div></div>';
  const surface = d.querySelector<HTMLElement>(".crop-surface")!,
    selection = d.querySelector<HTMLElement>(".crop-selection")!,
    shade = d.querySelector("path")!,
    error = d.querySelector<HTMLElement>(".crop-error")!,
    dimensions = d.querySelector(".crop-dimensions")!;
  let rect = structuredClone(c.crop),
    closed = false,
    cancelGesture: (() => void) | null = null;
  const source =
    asset.kind === "image" ? new Image() : document.createElement("video");
  source.className = "crop-source";
  surface.prepend(source);
  surface.style.aspectRatio = String(asset.width / asset.height);
  surface.style.width = `min(100%,${(46 * asset.width) / asset.height}vh)`;
  source.src = ctx.url(asset.id);
  if (source instanceof HTMLVideoElement) {
    source.muted = true;
    source.preload = "auto";
    source.onloadedmetadata = () => {
      source.currentTime = Math.max(
        c.sourceIn / TICKS,
        Math.min(
          c.sourceOut / TICKS - 0.01,
          (c.sourceIn + Math.max(0, session.playhead - c.start) * c.speed) /
            TICKS,
        ),
      );
    };
  }
  source.onerror = () =>
    (error.textContent =
      "The source could not be previewed. Relink it in Your media.");
  const fields = new Map<string, HTMLInputElement>();
  for (const [key, label] of [
    ["x", "Left (%)"],
    ["y", "Top (%)"],
    ["w", "Width (%)"],
    ["h", "Height (%)"],
  ] as const) {
    const l = document.createElement("label");
    l.textContent = label;
    const input = document.createElement("input");
    input.type = "number";
    input.min = "0";
    input.max = "100";
    input.step = ".1";
    input.setAttribute("aria-label", label);
    input.onchange = () => {
      const next = { ...rect, [key]: Number(input.value) / 100 };
      if (
        !Number.isFinite(next[key]) ||
        next.x < 0 ||
        next.y < 0 ||
        next.w < 1 / asset.width ||
        next.h < 1 / asset.height ||
        next.x + next.w > 1.0000001 ||
        next.y + next.h > 1.0000001
      ) {
        error.textContent =
          "Keep the crop inside the source and at least one pixel wide and high.";
        render();
        return;
      }
      rect = next;
      render();
    };
    fields.set(key, input);
    l.append(input);
    d.querySelector(".crop-fields")!.append(l);
  }
  function render() {
    selection.style.left = rect.x * 100 + "%";
    selection.style.top = rect.y * 100 + "%";
    selection.style.width = rect.w * 100 + "%";
    selection.style.height = rect.h * 100 + "%";
    shade.setAttribute(
      "d",
      `M0 0H1V1H0Z M${rect.x} ${rect.y}v${rect.h}h${rect.w}v-${rect.h}Z`,
    );
    for (const [key, input] of fields)
      input.value = String(Math.round(rect[key as keyof Rect] * 100000) / 1000);
    dimensions.textContent = `${Math.round(rect.w * asset.width)} × ${Math.round(rect.h * asset.height)} px selected`;
  }
  function begin(e: PointerEvent, corner?: Corner) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const target = e.currentTarget as HTMLElement,
      bounds = surface.getBoundingClientRect(),
      original = structuredClone(rect);
    let canceled = false;
    target.setPointerCapture(e.pointerId);
    cancelGesture = () => {
      canceled = true;
      rect = original;
      render();
    };
    target.onpointermove = (ev) => {
      if (canceled) return;
      const dx = (ev.clientX - e.clientX) / bounds.width,
        dy = (ev.clientY - e.clientY) / bounds.height;
      rect = corner
        ? resizeCrop(
            original,
            corner,
            dx,
            dy,
            1 / asset.width,
            1 / asset.height,
          )
        : moveCrop(original, dx, dy);
      error.textContent = "";
      render();
    };
    const finish = (ev: PointerEvent) => {
      if (ev.type === "pointercancel") cancelGesture?.();
      target.onpointermove = null;
      target.onpointerup = null;
      target.onpointercancel = null;
      cancelGesture = null;
    };
    target.onpointerup = finish;
    target.onpointercancel = finish;
  }
  selection.onpointerdown = (e) => begin(e);
  function keyboard(e: KeyboardEvent, corner?: Corner) {
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key))
      return;
    e.preventDefault();
    e.stopPropagation();
    const step = e.shiftKey ? 10 : 1,
      dx =
        (e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0) /
        asset.width,
      dy =
        (e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0) /
        asset.height;
    rect = corner
      ? resizeCrop(rect, corner, dx, dy, 1 / asset.width, 1 / asset.height)
      : moveCrop(rect, dx, dy);
    render();
  }
  selection.onkeydown = (e) => keyboard(e);
  for (const [corner, name] of [
    ["nw", "top-left"],
    ["ne", "top-right"],
    ["sw", "bottom-left"],
    ["se", "bottom-right"],
  ] as const) {
    const handle = document.createElement("button");
    handle.type = "button";
    handle.className = "crop-handle " + corner;
    handle.setAttribute("aria-label", "Resize " + name + " corner");
    handle.onpointerdown = (e) => begin(e, corner);
    handle.onkeydown = (e) => keyboard(e, corner);
    selection.append(handle);
  }
  function close() {
    if (closed) return;
    closed = true;
    if (source instanceof HTMLVideoElement) {
      source.pause();
      source.removeAttribute("src");
      source.load();
    }
    source.onerror = null;
    d.close();
    d.remove();
  }
  d.oncancel = (e) => {
    if (cancelGesture) {
      e.preventDefault();
      cancelGesture();
    } else close();
  };
  d.querySelector<HTMLButtonElement>(".crop-close")!.onclick = close;
  d.querySelector<HTMLButtonElement>(".crop-cancel")!.onclick = close;
  d.querySelector<HTMLButtonElement>(".crop-reset")!.onclick = () => {
    rect = { x: 0, y: 0, w: 1, h: 1 };
    error.textContent = "";
    render();
  };
  d.querySelector<HTMLButtonElement>(".crop-apply")!.onclick = () => {
    try {
      ctx.commit(updateClip(ctx.project(), c.id, { crop: rect }));
      close();
    } catch (e) {
      error.textContent = (e as Error).message;
    }
  };
  document.body.append(d);
  d.showModal();
  render();
}
