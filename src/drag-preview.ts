import { TICKS, type Asset } from "./core";

let activePreview: HTMLCanvasElement | undefined;
export function clearDragPreview() {
  activePreview?.remove();
  activePreview = undefined;
  document
    .querySelectorAll(".drag-source, .drag-target, .clip-drop-preview")
    .forEach((el) => {
      if (el.classList.contains("clip-drop-preview")) el.remove();
      else el.classList.remove("drag-source", "drag-target");
    });
}
document.addEventListener("dragend", clearDragPreview);
document.addEventListener("drop", clearDragPreview, true);

/** Rasterize just the thumbnail and caption, never the source card's controls. */
export function prepareDragPreview(
  asset: Asset,
  thumbnail: HTMLImageElement,
  effect: "copy" | "move" = "copy",
) {
  const canvas = document.createElement("canvas");
  canvas.width = 224 * 2;
  canvas.height = 148 * 2;
  canvas.className = "media-drag-preview";
  canvas.setAttribute("aria-hidden", "true");
  const ctx = canvas.getContext("2d")!;
  function paint() {
    ctx.resetTransform();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.scale(2, 2);
    ctx.fillStyle = "#273b3e";
    ctx.beginPath();
    ctx.roundRect(0, 0, 224, 148, 10);
    ctx.fill();
    if (thumbnail.complete && thumbnail.naturalWidth) {
      const scale = Math.min(
        216 / thumbnail.naturalWidth,
        100 / thumbnail.naturalHeight,
      );
      const w = thumbnail.naturalWidth * scale,
        h = thumbnail.naturalHeight * scale;
      ctx.drawImage(thumbnail, 4 + (216 - w) / 2, 4 + (100 - h) / 2, w, h);
    } else {
      ctx.fillStyle = "#a4e7cf";
      ctx.font = "28px system-ui";
      ctx.fillText(asset.kind === "image" ? "▧" : "▷", 96, 65);
      ctx.font = "11px system-ui";
      ctx.fillText("Preview unavailable", 57, 88);
    }
    ctx.strokeStyle = "#a4e7cf";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(0.5, 0.5, 223, 147, 10);
    ctx.stroke();
    ctx.fillStyle = "#eef4f5";
    ctx.font = "12px system-ui";
    let name = asset.name;
    while (ctx.measureText(name).width > 196 && name.length > 1)
      name = name.slice(0, -2) + "…";
    ctx.fillText(name, 12, 122);
    ctx.fillStyle = "#a4e7cf";
    ctx.font = "10px system-ui";
    ctx.fillText(
      `${asset.kind === "image" ? "5.0" : (asset.duration / TICKS).toFixed(1)} s · ${asset.kind}`,
      12,
      138,
    );
  }
  thumbnail.addEventListener("load", paint);
  thumbnail.addEventListener("error", paint);
  paint();
  return (event: DragEvent) => {
    clearDragPreview();
    if (!event.dataTransfer) return;
    paint();
    activePreview = canvas;
    document.body.append(canvas);
    event.dataTransfer.effectAllowed = effect;
    event.dataTransfer.setDragImage(canvas, 32, 24);
    // Defer source styling until the browser has captured the drag image.
    const source = event.currentTarget as HTMLElement | null;
    requestAnimationFrame(() => {
      if (activePreview === canvas) source?.classList.add("drag-source");
    });
  };
}
