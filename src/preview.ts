import {
  CAPTION_FONT,
  CAPTION_HIGHLIGHT,
  captionPageAt,
  captionPages,
  captionState,
  captionY,
} from "./captions";
import { icon } from "./icons";
import {
  preparedSource,
  rejectPreparedSource,
  previewPreparationStatus,
} from "./preview-cache";
import { correctPixels, hasColor, type ColorCorrection } from "./color";
import { PHOTO_OUTRO_COLOR, photoCrop } from "./photo-outro";
import { fadeLevel } from "./fades";
import { PlaybackGate, coversBuffer } from "./playback";
import { nearbyClips, geometry } from "./composition";
import {
  TICKS,
  projectDuration,
  duration,
  type Project,
  type Clip,
} from "./core";
import { session, previewChanges } from "./session";
import { mixGain } from "./audio";
import { FLASH, impactOffset, shakeGeometry } from "./music-impacts";
let sharedAudio: AudioContext | null = null;
type PreviewOptions = {
  range?: { from: number; to: number };
  onPosition?: (tick: number) => void;
  onSelect?: (id: string) => void;
  colorForClip?: (clip: Clip) => ColorCorrection | undefined;
  originalClip?: () => string;
  onTransform?: (id: string, t: Clip["transform"]) => void;
};
let persistent: {
  id: string;
  mount: (
    parent: Element,
    p: Project,
    url: (id: string) => string,
    options: PreviewOptions,
  ) => void;
  dispose: () => void;
} | null = null;
export function releasePreview() {
  persistent?.dispose();
  persistent = null;
}
export function mountPreview(
  parent: Element,
  p: Project,
  mediaUrl: (id: string) => string,
  options: PreviewOptions = {},
) {
  if (persistent?.id === p.id) {
    persistent.mount(parent, p, mediaUrl, options);
    return;
  }
  releasePreview();
  let assets: Map<string, Project["assets"][number]>;
  let endTick = 0;
  let startTick = 0;
  let projectGain = 1;
  let subtitles: ReturnType<typeof captionPages> = [];
  function setSnapshot(next: Project) {
    p = structuredClone(next);
    // Only the slideshow's private rendering snapshot is reduced; exports retain originals.
    if (p.slideshow) {
      const scale = Math.min(1, 1280 / Math.max(p.width, p.height));
      p.width = Math.max(1, Math.round(p.width * scale));
      p.height = Math.max(1, Math.round(p.height * scale));
      if (p.photoOutro)
        for (const tile of p.photoOutro.tiles) {
          tile.x *= scale;
          tile.y *= scale;
          tile.width *= scale;
          tile.height *= scale;
        }
    }
    for (const track of p.tracks) track.sort((a, b) => a.start - b.start);
    assets = new Map(p.assets.map((a) => [a.id, a]));
    const total = projectDuration(p);
    endTick = Math.max(0, Math.min(total, options.range?.to ?? total));
    startTick = Math.max(0, Math.min(endTick, options.range?.from ?? 0));
    projectGain = mixGain(p);
    subtitles = p.captions
      ? captionPages(p.captions, p.width, p.height, (endTick * 1000) / TICKS)
      : [];
  }
  setSnapshot(p);
  const canvas = document.createElement("canvas");
  canvas.width = p.width;
  canvas.height = p.height;
  canvas.style.width = "100%";
  canvas.style.maxWidth = `min(720px, ${(65 * p.width) / p.height}vh)`;
  canvas.style.height = "auto";
  canvas.style.maxHeight = "none";
  canvas.style.background = "black";
  const ctx = canvas.getContext("2d")!;
  let impactShake = shakeGeometry(p.width, p.height);
  const stage = document.createElement("div");
  stage.className = "preview-stage";
  stage.append(canvas);
  parent.append(stage);
  const controls = document.createElement("div");
  controls.className = "playback-controls";
  const play = document.createElement("button");
  if (play.getAttribute("aria-label") !== (session.playing ? "Pause" : "Play"))
    play.innerHTML = icon(session.playing ? "pause" : "play");
  play.setAttribute("aria-label", session.playing ? "Pause" : "Play");
  play.title = session.playing ? "Pause" : "Play";
  play.dataset.playback = "true";
  const seek = document.createElement("input");
  seek.type = "range";
  seek.min = String(startTick);
  seek.max = String(endTick);
  seek.step = String(TICKS / 30);
  seek.value = String(session.playhead);
  seek.setAttribute("aria-label", "Preview time");
  seek.oninput = () => {
    session.playhead = Number(seek.value);
    gate.reset();
  };
  const time = document.createElement("span"),
    meter = document.createElement("meter");
  meter.min = 0;
  meter.max = 1;
  meter.setAttribute("aria-label", "Output peak");
  const meterLabel = document.createElement("label");
  meterLabel.className = "audio-peak";
  meterLabel.title = "Audio peak level — how loud the mixed output is";
  meterLabel.append(document.createTextNode("Audio"), meter);
  controls.append(play, seek, time, meterLabel);
  const bufferStatus = document.createElement("div");
  bufferStatus.className = "preview-buffer-status";
  bufferStatus.role = "status";
  bufferStatus.hidden = true;
  stage.append(bufferStatus);
  const gate = new PlaybackGate();

  parent.append(controls);
  let fit: ResizeObserver | null = null;
  function observeLayout() {
    fit?.disconnect();
    if (parent.classList.contains("editor-preview")) {
      fit = new ResizeObserver(() => {
        wake();
        const bounds = stage.getBoundingClientRect();
        const ratio = Math.min(
          bounds.width / p.width,
          bounds.height / p.height,
        );
        canvas.style.width = Math.max(1, p.width * ratio) + "px";
        canvas.style.height = Math.max(1, p.height * ratio) + "px";
        canvas.style.maxWidth = "none";
      });
      fit.observe(stage);
    } else {
      canvas.style.width = "100%";
      canvas.style.height = "auto";
      canvas.style.maxWidth = `min(720px, ${(65 * p.width) / p.height}vh)`;
    }
  }
  observeLayout();
  type Resource = {
    key: string;
    clipId: string;
    assetId: string;
    path: string;
    offset: number;
    end: number;
    el: HTMLImageElement | HTMLMediaElement;
    proxy: boolean;
    used: number;
    error: boolean;
    decoded?: boolean;
    source?: MediaElementAudioSourceNode;
    gain?: GainNode;
  };
  const pool = new Map<string, Resource>();
  const sources = new Map<string, HTMLImageElement | HTMLMediaElement>();
  const current = new Map<string, Resource>();
  const previewErrors = new Set<string>();
  const gains = new Map<string, GainNode>();
  let audio: AudioContext | null = null,
    analyser: AnalyserNode | null = null;
  let clock = 0;
  function connectAudio(r: Resource) {
    if (!audio || !analyser || r.source || !(r.el instanceof HTMLMediaElement))
      return;
    r.gain = audio.createGain();
    r.source = audio.createMediaElementSource(r.el);
    r.source.connect(r.gain).connect(analyser);
  }
  const readinessEvents = [
    "load",
    "loadeddata",
    "loadedmetadata",
    "seeked",
    "canplay",
    "canplaythrough",
    "durationchange",
    "progress",
  ];
  function release(r: Resource) {
    r.source?.disconnect();
    r.gain?.disconnect();
    if (r.el instanceof HTMLMediaElement) {
      r.el.pause();
      r.el.removeAttribute("src");
      r.el.load();
    } else {
      r.el.onload = null;
      r.el.onerror = null;
      r.el.removeAttribute("src");
    }
    for (const event of readinessEvents) r.el.removeEventListener(event, wake);
    pool.delete(r.key);
    if (current.get(r.clipId) === r) {
      current.delete(r.clipId);
      sources.delete(r.clipId);
      gains.delete(r.clipId);
    }
  }
  function resource(id: string, assetId: string, from: number) {
    const a = assets.get(assetId)!;
    const prepared = a.kind === "video" ? preparedSource(a, from) : null;
    const resourceId =
      p.slideshow && a.kind === "image" ? `slideshow-image/${assetId}` : id;
    const key = `${resourceId}/${a.path}/${prepared ? `${prepared.url}/${prepared.epoch}` : "original"}`;
    let r = pool.get(key);
    if (!r) {
      const el =
        a.kind === "image"
          ? new Image()
          : document.createElement(a.kind === "audio" ? "audio" : "video");
      r = {
        key,
        clipId: id,
        assetId,
        path: a.path,
        offset: prepared?.offset ?? 0,
        end: prepared?.end ?? a.duration / TICKS,
        el,
        proxy: !!prepared,
        used: ++clock,
        error: false,
      };
      pool.set(key, r);
      const created = r;
      for (const event of readinessEvents) el.addEventListener(event, wake);
      let originalFallback = false;
      el.onerror = () => {
        if (
          p.slideshow &&
          el instanceof HTMLImageElement &&
          !originalFallback
        ) {
          originalFallback = true;
          el.src = mediaUrl(a.id);
          return;
        }
        wake();
        created.error = true;
        if (created.proxy) rejectPreparedSource(a, created.offset);
      };
      if (el instanceof HTMLMediaElement) {
        el.preload = "auto";
        el.preservesPitch = false;
      }
      if (p.slideshow && el instanceof HTMLImageElement) {
        el.decoding = "async";
        el.onload = () => {
          void el
            .decode()
            .then(() => {
              if (!pool.has(key)) return;
              created.decoded = true;
              wake();
            })
            .catch(() => {
              created.error = true;
              wake();
            });
        };
      }
      el.src =
        p.slideshow && a.kind === "image"
          ? mediaUrl(a.id).replace("/api/media?", "/api/thumbnail?") +
            "&preview=1"
          : (prepared?.url ??
            mediaUrl(a.id) + (a.kind === "video" ? "&proxy=1" : ""));
      connectAudio(r);
    }
    r.used = ++clock;
    if (p.slideshow && a.kind === "image") r.clipId = id;
    // Warm the replacement before switching, so a finished proxy does not interrupt playback.
    const old = current.get(id);
    if (
      r.el instanceof HTMLMediaElement &&
      r.el.readyState >= 1 &&
      !r.el.seeking &&
      Math.abs(r.el.currentTime - (from - r.offset)) > 0.1
    )
      r.el.currentTime = Math.max(0, from - r.offset);
    if (
      old &&
      old !== r &&
      old.path === a.path &&
      !old.error &&
      from >= old.offset &&
      from < old.end &&
      r.el instanceof HTMLMediaElement &&
      (r.el.readyState < 2 ||
        r.el.seeking ||
        !coversBuffer(
          r.el.buffered,
          from - r.offset,
          Math.min(r.end - r.offset, from - r.offset + 0.12),
        ))
    ) {
      r = old;
    }
    if (old && old !== r && old.el instanceof HTMLMediaElement) old.el.pause();
    current.set(id, r);
    sources.set(id, r.el);
    if (r.gain) gains.set(id, r.gain);
    else gains.delete(id);
    return r;
  }
  async function initAudio() {
    if (!audio) {
      audio = sharedAudio ||= new AudioContext();
      analyser = audio.createAnalyser();
      analyser.fftSize = 256;
      analyser.connect(audio.destination);
      for (const r of pool.values()) connectAudio(r);
      for (const [id, r] of current) if (r.gain) gains.set(id, r.gain);
    }
    await audio.resume();
  }
  const toggle = () => {
    session.playing = !session.playing;
    if (session.playing && session.playhead >= endTick)
      session.playhead = startTick;
    if (session.playing) void initAudio();
    if (
      play.getAttribute("aria-label") !== (session.playing ? "Pause" : "Play")
    )
      play.innerHTML = icon(session.playing ? "pause" : "play");
    play.setAttribute("aria-label", session.playing ? "Pause" : "Play");
    play.title = session.playing ? "Pause" : "Play";
  };
  const overlay = document.createElement("div");
  overlay.className = "preview-overlay";
  overlay.setAttribute("role", "group");
  overlay.setAttribute("aria-label", "Preview transport");
  function overlayButton(label: string, content: string, action: () => void) {
    const button = document.createElement("button");
    button.setAttribute("aria-label", label);
    button.title = label;
    button.innerHTML = content;
    button.onclick = (event) => {
      event.stopPropagation();
      action();
    };
    overlay.append(button);
    return button;
  }
  function jump(ticks: number, frame = false) {
    const step = TICKS / p.fps;
    if (frame) session.playing = false;
    const target = frame
      ? Math.round(session.playhead / step) * step + ticks
      : session.playhead + ticks;
    session.playhead = Math.max(
      startTick,
      Math.min(Math.max(startTick, endTick - step), target),
    );
    gate.reset();
  }
  const previousFrame = overlayButton("Previous frame", "−", () =>
    jump(-TICKS / p.fps, true),
  );
  overlayButton("Back 10 seconds", "↶<small>10</small>", () =>
    jump(-10 * TICKS),
  );
  const overlayPlay = overlayButton("Play preview", icon("play"), toggle);
  overlayButton("Forward 10 seconds", "↷<small>10</small>", () =>
    jump(10 * TICKS),
  );
  const nextFrame = overlayButton("Next frame", "+", () =>
    jump(TICKS / p.fps, true),
  );
  stage.append(overlay);
  function updateOverlay() {
    const label = session.playing ? "Pause preview" : "Play preview";
    if (overlayPlay.getAttribute("aria-label") !== label) {
      overlayPlay.innerHTML = icon(session.playing ? "pause" : "play");
      overlayPlay.setAttribute("aria-label", label);
      overlayPlay.title = label;
    }
    previousFrame.hidden = nextFrame.hidden = session.playing;
  }
  updateOverlay();
  play.onclick = toggle;
  if (sharedAudio?.state === "running") void initAudio();
  let last = performance.now(),
    disposed = false;
  let raf: number | undefined;
  const preparationStatus = document.createElement("span");
  preparationStatus.className = "preview-preparation-status";
  preparationStatus.role = "status";
  stage.append(preparationStatus);
  const peaks = new Float32Array(256);
  const activeGeometry: {
    id: string;
    x: number;
    y: number;
    w: number;
    h: number;
  }[] = [];
  function sync(
    id: string,
    time: number,
    speed: number,
    volume: number,
    muted: boolean,
  ) {
    const el = sources.get(id);
    if (!(el instanceof HTMLMediaElement)) return;
    time -= current.get(id)?.offset ?? 0;
    if (
      el.readyState >= 1 &&
      !el.seeking &&
      Math.abs(el.currentTime - time) > 0.1
    )
      el.currentTime = Math.max(0, time);
    el.playbackRate = speed;
    el.muted = muted;
    const gain = gains.get(id);
    if (gain) {
      el.volume = 1;
      gain.gain.value = volume * projectGain;
    } else el.volume = Math.min(1, volume * projectGain);
  }
  let view = { x: 0, y: 0, scale: 1 };
  let transforming = false;
  const transformBoxes = new Map<string, HTMLDivElement>();
  const cornerNames = ["top-left", "top-right", "bottom-left", "bottom-right"];
  // Paint the outro at the final overlay pass, before any text overlays.
  let pendingPhotoTick: number | undefined;
  function updateTransformBoxes(enabled: boolean) {
    if (pendingPhotoTick !== undefined) {
      const photoTick = pendingPhotoTick;
      pendingPhotoTick = undefined;
      if (!enabled) drawPhotoOutro(photoTick);
    }
    const selected = enabled
      ? activeGeometry.filter((box) => session.selection.includes(box.id))
      : [];
    for (const [id, element] of transformBoxes) {
      if (!selected.some((box) => box.id === id)) {
        element.remove();
        transformBoxes.delete(id);
      }
    }
    if (!selected.length) return;
    const canvasRect = canvas.getBoundingClientRect();
    const stageRect = stage.getBoundingClientRect();
    const screenScale = (canvasRect.width / p.width) * view.scale;
    for (const box of selected) {
      let element = transformBoxes.get(box.id);
      if (!element) {
        element = document.createElement("div");
        element.className = "preview-transform-box";
        element.dataset.clip = box.id;
        for (const name of cornerNames) {
          const handle = document.createElement("button");
          handle.type = "button";
          handle.className = "preview-resize-handle " + name;
          handle.setAttribute("aria-label", "Resize " + name + " corner");
          handle.title = "Drag to resize proportionally";
          handle.onpointerdown = (event) =>
            canvas.onpointerdown?.call(canvas, event);
          element.append(handle);
        }
        stage.append(element);
        transformBoxes.set(box.id, element);
      }
      element.style.left =
        canvasRect.left -
        stageRect.left +
        (box.x - view.x) * screenScale +
        "px";
      element.style.top =
        canvasRect.top - stageRect.top + (box.y - view.y) * screenScale + "px";
      element.style.width = box.w * screenScale + "px";
      element.style.height = box.h * screenScale + "px";
    }
  }
  const outroImages = new Map<
    string,
    {
      src: string;
      path: string;
      image: HTMLImageElement;
      decoded?: boolean;
      error?: boolean;
    }
  >();
  function outroUrl(id: string) {
    return p.slideshow
      ? mediaUrl(id).replace("/api/media?", "/api/thumbnail?") + "&preview=1"
      : mediaUrl(id);
  }
  function preloadPhotoOutro() {
    const tiles = p.photoOutro?.tiles ?? [];
    const ids = new Set(tiles.map((t) => t.assetId));
    for (const [id, resource] of outroImages) {
      if (
        ids.has(id) &&
        resource.src === outroUrl(id) &&
        resource.path === assets.get(id)?.path
      )
        continue;
      resource.image.onload = null;
      resource.image.onerror = null;
      resource.image.removeAttribute("src");
      outroImages.delete(id);
    }
    for (const { assetId } of tiles) {
      if (outroImages.has(assetId)) continue;
      const asset = assets.get(assetId);
      if (!asset) continue;
      const src = outroUrl(assetId);
      const image = new Image();
      const entry = {
        src,
        path: asset.path,
        image,
        decoded: false,
        error: false,
      };
      outroImages.set(assetId, entry);
      if (p.slideshow) {
        image.decoding = "async";
        image.onload = () => {
          void image
            .decode()
            .then(() => {
              entry.decoded = true;
              wake();
            })
            .catch(() => {
              entry.error = true;
              wake();
            });
        };
        let fallback = false;
        image.onerror = () => {
          if (!fallback) {
            fallback = true;
            image.src = mediaUrl(assetId);
          } else {
            entry.error = true;
            wake();
          }
        };
      } else image.onload = wake;
      image.src = src;
    }
  }
  function outroReady(tick: number, ahead = 0) {
    if (!p.slideshow || !p.photoOutro) return true;
    const frame = tick / (TICKS / p.fps);
    if (frame >= p.photoOutro.endFrame) return true;
    return p.photoOutro.tiles
      .filter((tile) => tile.showFrame <= frame + ahead * p.fps)
      .every((tile) => outroImages.get(tile.assetId)?.decoded);
  }
  function drawPhotoOutro(tick: number) {
    const outro = p.photoOutro;
    const frame = Math.floor(tick / (TICKS / p.fps));
    if (!outro || frame < outro.startFrame || frame >= outro.endFrame) return;
    ctx.fillStyle = PHOTO_OUTRO_COLOR;
    ctx.fillRect(0, 0, p.width, p.height);
    for (const tile of outro.tiles) {
      if (frame < tile.showFrame) continue;
      const image = outroImages.get(tile.assetId)?.image;
      const asset = assets.get(tile.assetId);
      if (!image?.complete || !image.naturalWidth || !asset) continue;
      const crop = photoCrop(
        asset.width,
        asset.height,
        tile.width,
        tile.height,
      );
      const rx = image.naturalWidth / asset.width;
      const ry = image.naturalHeight / asset.height;
      ctx.drawImage(
        image,
        crop.x * rx,
        crop.y * ry,
        crop.w * rx,
        crop.h * ry,
        tile.x,
        tile.y,
        tile.width,
        tile.height,
      );
    }
  }
  const colorFrames = new Map<
    string,
    { canvas: HTMLCanvasElement; key: string }
  >();
  function drawSubtitles(tick: number) {
    if (!p.captions) return;
    const frameMs = (Math.floor(tick / (TICKS / 30)) * 1000) / 30;
    const page = captionPageAt(subtitles, frameMs);
    if (!page) return;
    const style = p.captions.style;
    const pieces = captionState(page, style.animation, frameMs);
    ctx.save();
    ctx.font = `bold ${page.size}px "${CAPTION_FONT}", Arial, sans-serif`;
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    ctx.lineJoin = "round";
    ctx.lineWidth = Math.max(2, page.size * 0.13);
    ctx.strokeStyle = "#000";
    let x =
      (p.width -
        ctx.measureText(page.words.map((w) => w.text).join(" ")).width) /
      2;
    const y = captionY(style.position, p.height, page.size);
    for (const [i, piece] of pieces.entries()) {
      if (!piece.text) continue;
      ctx.fillStyle = piece.active ? CAPTION_HIGHLIGHT : "#fff";
      ctx.strokeText(piece.text, x, y);
      ctx.fillText(piece.text, x, y);
      x += ctx.measureText(page.words[i].text + " ").width;
    }
    ctx.restore();
  }

  function draw(canRender = true) {
    const tick = Math.min(session.playhead, Math.max(0, endTick - 1));
    options.onPosition?.(session.playhead);
    updateOverlay();
    seek.value = String(session.playhead);
    time.textContent = options.range
      ? ` (${(startTick / TICKS).toFixed(2)}–${(endTick / TICKS).toFixed(2)} s) ${(session.playhead / TICKS).toFixed(2)} s`
      : ` ${(session.playhead / TICKS).toFixed(2)} / ${(endTick / TICKS).toFixed(2)} s`;
    if (
      play.getAttribute("aria-label") !== (session.playing ? "Pause" : "Play")
    )
      play.innerHTML = icon(session.playing ? "pause" : "play");
    play.setAttribute("aria-label", session.playing ? "Pause" : "Play");
    play.title = session.playing ? "Pause" : "Play";
    if (!canRender) return;
    const active = nearbyClips(p.tracks, tick).map((clip) => ({
      clip,
      asset: assets.get(clip.assetId)!,
      sourceSeconds: (clip.sourceIn + (tick - clip.start) * clip.speed) / TICKS,
    }));
    const framing = session.tool === "move" && !!options.onTransform;
    stage.classList.toggle("move-tool", framing);
    if (!transforming) {
      view = { x: 0, y: 0, scale: 1 };
      if (framing) {
        let left = 0,
          top = 0,
          right = p.width,
          bottom = p.height;
        for (const { clip, asset } of active) {
          if (!session.selection.includes(clip.id)) continue;
          const box = geometry(p, clip, asset);
          left = Math.min(left, box.x);
          top = Math.min(top, box.y);
          right = Math.max(right, box.x + box.w);
          bottom = Math.max(bottom, box.y + box.h);
        }
        // Fit both the output and the full selection, with room for corner targets.
        const scale =
          Math.min(p.width / (right - left), p.height / (bottom - top)) * 0.8;
        view = {
          x: (left + right) / 2 - p.width / scale / 2,
          y: (top + bottom) / 2 - p.height / scale / 2,
          scale,
        };
      }
    }
    ctx.resetTransform();
    ctx.fillStyle = framing ? "#1c2830" : "black";
    ctx.fillRect(0, 0, p.width, p.height);
    ctx.setTransform(
      view.scale,
      0,
      0,
      view.scale,
      -view.x * view.scale,
      -view.y * view.scale,
    );
    ctx.fillStyle = "black";
    ctx.fillRect(0, 0, p.width, p.height);
    let buffering = false;
    const activeIds = active.map((f) => f.clip.id);
    const m = p.music,
      musicActive =
        m && tick >= m.start && tick < m.start + m.sourceOut - m.sourceIn;
    if (musicActive) {
      activeIds.push("music");
    }
    for (const [id, el] of sources)
      if (el instanceof HTMLMediaElement && !activeIds.includes(id)) el.pause();
    activeGeometry.length = 0;
    for (const { clip: c, asset: a, sourceSeconds } of active) {
      const el = sources.get(c.id)!;
      if (el instanceof HTMLMediaElement) {
        if (
          el.readyState < 2 ||
          el.seeking ||
          !(el instanceof HTMLVideoElement)
        ) {
          buffering = true;
          continue;
        }
      } else if (!el.complete || !el.naturalWidth) {
        buffering = true;
        continue;
      }
      const { sx, sy, sw, sh, w, h, x, y } = geometry(p, c, a);
      const rx =
          el instanceof HTMLVideoElement
            ? el.videoWidth / a.width
            : p.slideshow && el instanceof HTMLImageElement
              ? el.naturalWidth / a.width
              : 1,
        ry =
          el instanceof HTMLVideoElement
            ? el.videoHeight / a.height
            : p.slideshow && el instanceof HTMLImageElement
              ? el.naturalHeight / a.height
              : 1;
      ctx.save();
      if (!framing || !session.selection.includes(c.id)) {
        ctx.beginPath();
        ctx.rect(0, 0, p.width, p.height);
        ctx.clip();
      }
      ctx.globalAlpha = fadeLevel(c, duration(c), tick, "video");
      const color = options.colorForClip ? options.colorForClip(c) : c.color;
      if (hasColor(color) && options.originalClip?.() !== c.id) {
        let cached = colorFrames.get(c.id);
        if (!cached) {
          cached = { canvas: document.createElement("canvas"), key: "" };
          colorFrames.set(c.id, cached);
        }
        const cw = Math.max(1, Math.min(w, p.width)),
          ch = Math.max(1, Math.min(h, p.height));
        const key = JSON.stringify([
          el.src,
          el instanceof HTMLVideoElement ? el.currentTime : 0,
          sx,
          sy,
          sw,
          sh,
          cw,
          ch,
          color,
        ]);
        if (cached.key !== key) {
          cached.canvas.width = cw;
          cached.canvas.height = ch;
          const scratch = cached.canvas.getContext("2d", {
            willReadFrequently: true,
          })!;
          scratch.drawImage(
            el as CanvasImageSource,
            sx * rx,
            sy * ry,
            sw * rx,
            sh * ry,
            0,
            0,
            cw,
            ch,
          );
          const pixels = scratch.getImageData(0, 0, cw, ch);
          correctPixels(pixels.data, color!);
          scratch.putImageData(pixels, 0, 0);
          cached.key = key;
        }
        ctx.drawImage(cached.canvas, x, y, w, h);
      } else {
        ctx.drawImage(
          el as CanvasImageSource,
          sx * rx,
          sy * ry,
          sw * rx,
          sh * ry,
          x,
          y,
          w,
          h,
        );
      }
      ctx.restore();
      activeGeometry.push({ id: c.id, x, y, w, h });
    }
    pendingPhotoTick = tick;
    if (framing) {
      // Dim the workspace beyond the output without hiding the selected source.
      const left = view.x,
        top = view.y;
      const right = left + p.width / view.scale,
        bottom = top + p.height / view.scale;
      ctx.fillStyle = "#121c2670";
      ctx.fillRect(left, top, right - left, -top);
      ctx.fillRect(left, p.height, right - left, bottom - p.height);
      ctx.fillRect(left, 0, -left, p.height);
      ctx.fillRect(p.width, 0, right - p.width, p.height);
      const unit = p.width / Math.max(1, canvas.clientWidth) / view.scale;
      ctx.strokeStyle = "#e9edf1";
      ctx.lineWidth = unit;
      ctx.setLineDash([6 * unit, 4 * unit]);
      ctx.strokeRect(0, 0, p.width, p.height);
      ctx.setLineDash([]);
    }
    ctx.resetTransform();
    const effects = p.impactEffects;
    if (
      !framing &&
      effects &&
      p.music?.assetId === effects.musicId &&
      p.music.start === 0 &&
      p.music.sourceIn === 0 &&
      musicActive
    ) {
      const offset = impactOffset(
        effects.frames,
        Math.floor(tick / (TICKS / 30)),
      );
      if (effects.shake && offset < impactShake.offsets.length) {
        const [x, y] = impactShake.offsets[offset];
        ctx.drawImage(canvas, x, y, impactShake.width, impactShake.height);
      }
      if (effects.flash && offset < FLASH.length) {
        ctx.fillStyle = `rgba(255,255,255,${FLASH[offset]})`;
        ctx.fillRect(0, 0, p.width, p.height);
      }
    }
    updateTransformBoxes(framing);
    if (!framing) drawSubtitles(tick);
    if (previewErrors.size)
      time.textContent =
        "Preview unavailable for " +
        [...previewErrors].join(", ") +
        ". Relink a supported source in Your media.";
    else if (buffering) time.textContent += " · Buffering preview…";
    if (analyser) {
      analyser.getFloatTimeDomainData(peaks);
      meter.value = peaks.reduce((v, n) => Math.max(v, Math.abs(n)), 0);
    }
  }
  canvas.onpointerdown = (e) => {
    if (!options.onSelect) return;
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const screenScale = (rect.width / p.width) * view.scale;
    const x = (e.clientX - rect.left) / screenScale + view.x;
    const y = (e.clientY - rect.top) / screenScale + view.y;
    const hitRadius = 16 / screenScale;
    // Selected corners take priority, including the half outside the frame border.
    const selectedCorner =
      session.tool === "move" &&
      activeGeometry.find(
        (b) =>
          session.selection.includes(b.id) &&
          [
            [b.x, b.y],
            [b.x + b.w, b.y],
            [b.x, b.y + b.h],
            [b.x + b.w, b.y + b.h],
          ].some(
            ([cx, cy]) =>
              Math.abs(cx - x) <= hitRadius && Math.abs(cy - y) <= hitRadius,
          ),
      );
    const box =
      selectedCorner ||
      [...activeGeometry]
        .reverse()
        .find((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h);
    if (!box) return;
    const c = p.tracks.flat().find((c) => c.id === box.id)!;
    if (session.tool !== "move" || !session.selection.includes(c.id)) {
      options.onSelect(c.id);
      return;
    }
    const original = structuredClone(c.transform);
    const corners = [
      [box.x, box.y],
      [box.x + box.w, box.y],
      [box.x, box.y + box.h],
      [box.x + box.w, box.y + box.h],
    ];
    const distances = corners.map(([cx, cy]) => Math.hypot(cx - x, cy - y));
    const nearest = distances.indexOf(Math.min(...distances)),
      corner = !!selectedCorner,
      signX = nearest % 2 ? 1 : -1,
      signY = nearest >= 2 ? 1 : -1;
    canvas.setPointerCapture(e.pointerId);
    transforming = true;
    let next = original,
      cancel = false;
    const key = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        cancel = true;
        c.transform = original;
        wake();
      }
    };
    window.addEventListener("keydown", key);
    canvas.onpointermove = (ev) => {
      if (cancel) return;
      const dx = (ev.clientX - e.clientX) / screenScale / p.width,
        dy = (ev.clientY - e.clientY) / screenScale / p.height;
      next = corner
        ? {
            ...original,
            scale: Math.max(
              0.02,
              original.scale *
                (1 +
                  ((dx * p.width) / box.w) * signX +
                  ((dy * p.height) / box.h) * signY),
            ),
          }
        : { ...original, x: original.x + dx, y: original.y + dy };
      c.transform = next;
      wake();
    };
    const end = (ev: PointerEvent) => {
      transforming = false;
      wake();
      window.removeEventListener("keydown", key);
      canvas.onpointermove = null;
      canvas.onpointerup = null;
      canvas.onpointercancel = null;
      c.transform = original;
      if (
        !cancel &&
        ev.type !== "pointercancel" &&
        (Math.abs(ev.clientX - e.clientX) > 2 ||
          Math.abs(ev.clientY - e.clientY) > 2)
      )
        options.onTransform?.(c.id, next);
    };
    canvas.onpointerup = end;
    canvas.onpointercancel = end;
  };
  type Demand = {
    assetId: string;
    id: string;
    from: number;
    to: number;
    active: boolean;
    speed: number;
    volume: number;
    muted: boolean;
  };
  function prepare(tick: number, seconds: number, commit = true) {
    tick = Math.min(tick, Math.max(0, endTick - 1));
    const demands: Demand[] = [];
    const until = Math.min(endTick, tick + seconds * TICKS);
    const nearby = p.slideshow
      ? p.tracks
          .flat()
          .filter((c) => c.start + duration(c) > tick && c.start <= until)
          .slice(0, 12)
      : nearbyClips(p.tracks, tick, until);
    for (const c of nearby) {
      const end = c.start + duration(c);
      if (end <= tick || c.start > until) continue;
      demands.push({
        id: c.id,
        assetId: c.assetId,
        from: (c.sourceIn + Math.max(0, tick - c.start) * c.speed) / TICKS,
        to: Math.min(
          c.imageDuration ? Infinity : c.sourceOut / TICKS,
          (c.sourceIn + Math.max(0, Math.min(until, end) - c.start) * c.speed) /
            TICKS,
        ),
        active: c.start <= tick && tick < end,
        speed: c.speed,
        volume: c.volume * fadeLevel(c, duration(c), tick, "audio"),
        muted: c.muted,
      });
    }
    const m = p.music;
    if (
      m &&
      !m.muted &&
      m.start + m.sourceOut - m.sourceIn > tick &&
      m.start <= until
    ) {
      const asset = assets.get(m.assetId)!;
      const el = sources.get("music");
      // Gapless MP3 decoding can omit encoder padding counted by ffprobe.
      const sourceDuration =
        el instanceof HTMLMediaElement &&
        current.get("music")?.assetId === asset.id &&
        Number.isFinite(el.duration) &&
        el.duration > 0
          ? el.duration
          : asset.duration / TICKS;
      const position = (m.sourceIn + Math.max(0, tick - m.start)) / TICKS;
      const from = m.loop ? position % sourceDuration : position;
      demands.push({
        id: "music",
        assetId: m.assetId,
        from,
        to: Math.min(
          sourceDuration,
          from +
            Math.max(
              0,
              Math.min(until, m.start + m.sourceOut - m.sourceIn) -
                Math.max(tick, m.start),
            ) /
              TICKS,
        ),
        active: tick >= m.start,
        speed: 1,
        volume:
          m.volume * fadeLevel(m, m.sourceOut - m.sourceIn, tick, "audio"),
        muted: m.muted,
      });
    }
    for (const d of demands) {
      // Let the clock cross a loop boundary before seeking the same element.
      // Seeking a speculative next position would seek back on the next frame
      // if the readiness gate held the clock at the previous source position.
      if (!commit && d.id === "music" && p.music?.loop) continue;
      resource(d.id, d.assetId, d.from);
      const el = sources.get(d.id);
      if (el instanceof HTMLMediaElement) {
        el.preload = "auto";
        if (d.id === "music") el.loop = !!p.music?.loop;
        sync(d.id, d.from, d.speed, d.volume, d.muted);
      }
    }
    return demands;
  }
  function ready(d: Demand, ahead: boolean) {
    const el = sources.get(d.id);
    if (el instanceof HTMLMediaElement) {
      if (el.error || el.readyState < 2 || el.seeking) return false;
      return coversBuffer(
        el.buffered,
        d.from - (current.get(d.id)?.offset ?? 0),
        Math.max(
          d.from - (current.get(d.id)?.offset ?? 0),
          Math.min(
            d.to - (current.get(d.id)?.offset ?? 0),
            ahead
              ? Infinity
              : d.from - (current.get(d.id)?.offset ?? 0) + 0.12 * d.speed,
            Number.isFinite(el.duration) ? el.duration : d.to,
          ),
        ),
      );
    }
    return (
      !!el &&
      el.complete &&
      el.naturalWidth > 0 &&
      (!p.slideshow || !!current.get(d.id)?.decoded)
    );
  }
  const pendingPlays = new Set<string>();
  let lastTick = session.playhead;
  let readinessTimer: ReturnType<typeof setTimeout> | undefined;
  let readinessDelay = 100;
  function wake() {
    if (!disposed && raf === undefined) raf = requestAnimationFrame(loop);
  }
  function retryPausedFrame() {
    if (disposed || readinessTimer) return;
    readinessTimer = setTimeout(() => {
      readinessTimer = undefined;
      wake();
    }, readinessDelay);
    readinessDelay = Math.min(500, readinessDelay * 2);
  }
  function clearPausedRetry() {
    if (!readinessTimer && readinessDelay === 100) return;
    clearTimeout(readinessTimer);
    readinessTimer = undefined;
    readinessDelay = 100;
  }
  previewChanges.addEventListener("change", wake);
  function loop(now: number) {
    raf = undefined;
    if (disposed) return;
    if (!canvas.isConnected) {
      for (const r of pool.values())
        if (r.el instanceof HTMLMediaElement) r.el.pause();
      gate.reset();
      clearPausedRetry();
      fit?.disconnect();
      return;
    }
    if (Math.abs(session.playhead - lastTick) > TICKS * 0.075) gate.reset();
    let demands = prepare(session.playhead, p.slideshow ? 5 : 2);
    const activeDemands = demands.filter((d) => d.active);
    const currentFrameReady =
      activeDemands.every((d) => ready(d, false)) &&
      outroReady(session.playhead);
    if (
      !session.playing &&
      activeDemands.length &&
      !currentFrameReady &&
      activeDemands.every((d) => !current.get(d.id)?.error)
    )
      retryPausedFrame();
    else clearPausedRetry();
    const wasRunning = gate.running;
    let running = gate.update(
      session.playing,
      currentFrameReady,
      demands.every((d) => ready(d, true)) && outroReady(session.playhead, 5),
    );
    if (running && wasRunning) {
      const candidate = Math.min(
          endTick,
          session.playhead +
            (Math.min(50, Math.max(0, now - last)) * TICKS) / 1000,
        ),
        next = prepare(candidate, 0.12, false);
      if (
        next.filter((d) => d.active).every((d) => ready(d, false)) &&
        outroReady(candidate)
      ) {
        session.playhead = candidate;
        demands = next;
      } else {
        gate.update(true, false, false);
        running = false;
      }
    }
    if (session.playhead >= endTick) {
      session.playing = false;
      gate.reset();
      running = false;
    }
    for (const [id, el] of sources)
      if (el instanceof HTMLMediaElement) {
        if (running && demands.some((d) => d.id === id && d.active)) {
          if (el.paused && !pendingPlays.has(id)) {
            pendingPlays.add(id);
            void el
              .play()
              .then(() => {
                if (
                  disposed ||
                  !session.playing ||
                  !gate.running ||
                  sources.get(id) !== el
                )
                  el.pause();
              })
              .catch((e) => {
                if (e.name !== "AbortError" && sources.get(id) === el) {
                  session.playing = false;
                  gate.reset();
                }
              })
              .finally(() => pendingPlays.delete(id));
          }
        } else el.pause();
      }
    previewErrors.clear();
    for (const d of demands) {
      const r = current.get(d.id);
      if (r?.error && !r.proxy)
        previewErrors.add(assets.get(r.assetId)?.name ?? "source");
    }
    if (p.slideshow)
      for (const [id, entry] of outroImages) {
        if (entry.error)
          previewErrors.add(assets.get(id)?.name ?? "photo grid image");
      }
    if (previewErrors.size) {
      session.playing = false;
      gate.reset();
    }
    bufferStatus.hidden = !gate.buffering && !previewErrors.size;
    bufferStatus.textContent = p.slideshow
      ? "Preparing preview… Loading and decoding upcoming images. Playback resumes automatically; pause to cancel."
      : "Buffering… Waiting for up to 2 seconds ahead. Pause cancels automatic resume.";
    if (previewErrors.size)
      bufferStatus.textContent =
        "Preview unavailable for " +
        [...previewErrors].join(", ") +
        ". Relink a source supported by this browser.";
    play.dataset.transport = gate.buffering
      ? "buffering"
      : running
        ? "playing"
        : "paused";
    const preparationMessage = previewPreparationStatus();
    if (preparationStatus.textContent !== preparationMessage)
      preparationStatus.textContent = preparationMessage;
    const keep = new Set(demands.map((d) => d.id));
    for (const r of pool.values())
      if (!keep.has(r.clipId) && r.el instanceof HTMLMediaElement) r.el.pause();
    // Four active visual clips + music, four upcoming clips, and a small seek-back cache.
    const protectedResources = new Set(
      [...current.values()].filter((r) => keep.has(r.clipId)),
    );
    const removable = [...pool.values()]
      .filter((r) => !protectedResources.has(r))
      .sort((a, b) => a.used - b.used);
    while (pool.size > 16 && removable.length) release(removable.shift()!);
    for (const id of colorFrames.keys())
      if (!keep.has(id)) colorFrames.delete(id);
    last = now;
    lastTick = session.playhead;
    draw(
      demands.filter((d) => d.active).every((d) => ready(d, false)) &&
        outroReady(session.playhead),
    );
    if (session.playing) wake();
  }
  function mount(
    nextParent: Element,
    nextProject: Project,
    nextUrl: (id: string) => string,
    nextOptions: PreviewOptions,
  ) {
    parent = nextParent;
    options = nextOptions;
    setSnapshot(nextProject);
    impactShake = shakeGeometry(p.width, p.height);
    mediaUrl = nextUrl;
    if (!options.onTransform) {
      stage.classList.remove("move-tool");
      updateTransformBoxes(false);
    }
    if (canvas.width !== p.width || canvas.height !== p.height) {
      canvas.width = p.width;
      canvas.height = p.height;
    }
    seek.min = String(startTick);
    seek.max = String(endTick);
    parent.append(stage, controls);
    preloadPhotoOutro();
    observeLayout();
    const clips = new Map(p.tracks.flat().map((c) => [c.id, c.assetId]));
    if (p.music) clips.set("music", p.music.assetId);
    for (const r of pool.values())
      if (
        (p.slideshow && r.el instanceof HTMLImageElement
          ? !assets.has(r.assetId)
          : clips.get(r.clipId) !== r.assetId) ||
        assets.get(r.assetId)?.path !== r.path ||
        (p.slideshow && r.error)
      )
        release(r);
    if (p.slideshow) {
      for (const id of [...current.keys()])
        if (!clips.has(id)) {
          current.delete(id);
          sources.delete(id);
          gains.delete(id);
        }
    }
    last = performance.now();
    if (raf === undefined) raf = requestAnimationFrame(loop);
  }
  persistent = {
    id: p.id,
    mount,
    dispose: () => {
      disposed = true;
      previewChanges.removeEventListener("change", wake);
      clearPausedRetry();
      if (raf !== undefined) cancelAnimationFrame(raf);
      fit?.disconnect();
      for (const { image } of outroImages.values()) {
        image.onload = null;
        image.onerror = null;
        image.removeAttribute("src");
      }
      outroImages.clear();
      for (const r of [...pool.values()]) release(r);
      analyser?.disconnect();
      colorFrames.clear();
      stage.remove();
      controls.remove();
    },
  };
  preloadPhotoOutro();
  raf = requestAnimationFrame(loop);
}
