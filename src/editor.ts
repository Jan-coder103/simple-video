let dismissTimelineMenu: AbortController | undefined;
import {
  acceptFullPreview,
  automaticPreviewsEnabled,
  setAutomaticPreviews,
  suspendPreviewPreparation,
} from "./preview-cache";
import { neutralColor, type ColorCorrection } from "./color";
import { cropDialog } from "./crop";
import {
  TICKS,
  duration,
  projectDuration,
  split,
  removeClips,
  moveClips,
  updateClip,
  trim,
  gapAt,
  removeGap,
  snapTick,
  insertClipCopies,
  snapClipMove,
  edit,
  newClip,
  type Project,
  type Clip,
} from "./core";
import { session, invalidatePreview } from "./session";
import { mountPreview } from "./preview";
type Context = {
  project: () => Project;
  commit: (p: Project) => void;
  url: (id: string) => string;
  error: (e: unknown) => void;
};
function btn(parent: Element, label: string, action: () => void) {
  const b = document.createElement("button");
  b.textContent = label;
  b.onclick = () => {
    try {
      action();
    } catch (e) {
      parent.dispatchEvent(
        new CustomEvent("editor-error", { detail: e, bubbles: true }),
      );
    }
  };
  parent.append(b);
  return b;
}
function field(
  parent: Element,
  label: string,
  value: number,
  change: (v: number) => void,
  step = "0.01",
) {
  const l = document.createElement("label");
  l.textContent = label;
  const input = document.createElement("input");
  input.type = "number";
  input.step = step;
  input.value = String(value);
  input.setAttribute("aria-label", label);
  input.onchange = () => {
    try {
      change(Number(input.value));
    } catch (e) {
      parent.dispatchEvent(
        new CustomEvent("editor-error", { detail: e, bubbles: true }),
      );
    }
  };
  l.append(input);
  parent.append(l);
  return input;
}
function volume(
  parent: Element,
  label: string,
  value: number,
  change: (v: number) => void,
) {
  const number = field(parent, label, value * 100, (v) => change(v / 100), "1");
  number.min = "0";
  number.max = "200";
  const slider = document.createElement("input");
  slider.type = "range";
  slider.min = "0";
  slider.max = "200";
  slider.step = "1";
  slider.value = String(value * 100);
  slider.setAttribute("aria-label", label + " slider");
  slider.oninput = () => (number.value = slider.value);
  slider.onchange = () => {
    try {
      change(Number(slider.value) / 100);
    } catch (e) {
      parent.dispatchEvent(
        new CustomEvent("editor-error", { detail: e, bubbles: true }),
      );
    }
  };
  parent.append(slider);
}
let copiedColor: ColorCorrection | null = null;
export function mountEditor(parent: Element, ctx: Context) {
  const colorDrafts = new Map<string, ColorCorrection>();
  let originalClip = "";
  const p = ctx.project();
  parent.classList.add("timeline-editor");
  parent.addEventListener("editor-error", ((e: CustomEvent) =>
    ctx.error(e.detail)) as EventListener);
  parent.innerHTML =
    '<div class="editor-preview"></div><div class="toolbar"></div><div class="timeline-scroll" tabindex="0" role="region" aria-label="Timeline tracks — scroll to see more tracks"><div class="timeline"></div></div><div class="inspector"></div>';
  const preview = parent.querySelector(".editor-preview")!;
  mountPreview(preview, p, ctx.url, {
    onPosition: (tick) => {
      marker.style.left = (tick / TICKS) * session.zoom + "px";
    },
    colorForClip: (c) => colorDrafts.get(c.id) ?? c.color,
    originalClip: () => originalClip,
    onSelect: (id) => {
      session.selection = [id];
      ctx.commit(ctx.project());
    },
    onTransform: (id, transform) =>
      ctx.commit(updateClip(ctx.project(), id, { transform })),
  });
  const toolbar = parent.querySelector(".toolbar")!;
  btn(toolbar, "Cut at playhead", () =>
    ctx.commit(split(ctx.project(), session.playhead, session.selection)),
  );
  btn(toolbar, "Delete selected", () => {
    if (session.selection.length)
      ctx.commit(removeClips(ctx.project(), session.selection));
    session.selection = [];
  });
  btn(toolbar, "Hand tool", () => {
    session.tool = "hand";
  });
  btn(toolbar, "Move tool", () => {
    session.tool = "move";
  });
  const snap = btn(
    toolbar,
    "Snapping: " + (session.snapping ? "on" : "off"),
    () => {
      session.snapping = !session.snapping;
      snap.textContent = "Snapping: " + (session.snapping ? "on" : "off");
    },
  );
  const prepare = btn(toolbar, "Prepare smooth previews", () => {
    const controller = new AbortController();
    cancel.hidden = false;
    prepare.disabled = true;
    void (async () => {
      try {
        await suspendPreviewPreparation(true);
        const videos = p.assets.filter((a) => a.kind === "video");
        for (let i = 0; i < videos.length; i++) {
          prepare.textContent = `Preparing preview ${i + 1}/${videos.length}…`;
          const url = new URL(ctx.url(videos[i].id), location.href);
          url.pathname = "/api/proxy";
          const response = await fetch(url, { signal: controller.signal });
          if (!response.ok) throw Error((await response.json()).error);
          acceptFullPreview(videos[i]);
        }
        ctx.commit(ctx.project());
      } catch (e) {
        if ((e as Error).name !== "AbortError") ctx.error(e);
      } finally {
        await suspendPreviewPreparation(false);
        prepare.disabled = false;
        prepare.textContent = "Prepare smooth previews";
        cancel.hidden = true;
      }
    })();
    cancel.onclick = () => controller.abort();
  });
  const automatic = btn(
    toolbar,
    automaticPreviewsEnabled()
      ? "Automatic previews: on"
      : "Automatic previews: paused",
    () => {
      void setAutomaticPreviews(!automaticPreviewsEnabled()).then(() => {
        automatic.textContent = automaticPreviewsEnabled()
          ? "Automatic previews: on"
          : "Automatic previews: paused";
        automatic.setAttribute(
          "aria-pressed",
          String(automaticPreviewsEnabled()),
        );
      });
    },
  );
  automatic.setAttribute("aria-pressed", String(automaticPreviewsEnabled()));
  const cancel = document.createElement("button");
  cancel.textContent = "Cancel previews";
  cancel.hidden = true;
  toolbar.append(cancel);
  field(
    toolbar,
    "Timeline zoom",
    session.zoom,
    (v) => {
      session.zoom = Math.max(10, Math.min(400, v));
      ctx.commit(ctx.project());
    },
    "10",
  );
  const scroll = parent.querySelector<HTMLElement>(".timeline-scroll")!;
  scroll.scrollTop = session.trackScrollTop;
  scroll.scrollLeft = session.trackScrollLeft;
  scroll.onscroll = () => {
    if (!scroll.isConnected) return;
    session.trackScrollTop = scroll.scrollTop;
    session.trackScrollLeft = scroll.scrollLeft;
  };
  function contextMenu(
    x: number,
    y: number,
    items: { label: string; action: () => void }[],
    target: HTMLElement,
  ) {
    parent.querySelector(".clip-context-menu")?.remove();
    const menu = document.createElement("div");
    menu.className = "clip-context-menu";
    dismissTimelineMenu?.abort();
    dismissTimelineMenu = new AbortController();
    menu.popover = "manual";
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", "Timeline actions");
    const close = () => {
      dismissTimelineMenu?.abort();
      menu.hidePopover();
      menu.remove();
    };
    for (const item of items) {
      const button = document.createElement("button");
      button.role = "menuitem";
      button.textContent = item.label;
      button.onclick = () => {
        close();
        try {
          item.action();
        } catch (e) {
          ctx.error(e);
        }
      };
      menu.append(button);
    }
    menu.onkeydown = (e) => {
      e.stopPropagation();
      const buttons = Array.from(
          menu.querySelectorAll<HTMLButtonElement>("button"),
        ),
        index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === "Escape") {
        e.preventDefault();
        close();
        target.focus({ preventScroll: true });
      } else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) {
        e.preventDefault();
        buttons[
          e.key === "Home"
            ? 0
            : e.key === "End"
              ? buttons.length - 1
              : (index + (e.key === "ArrowDown" ? 1 : -1) + buttons.length) %
                buttons.length
        ].focus();
      }
    };
    parent.append(menu);
    document.addEventListener(
      "pointerdown",
      (event) => {
        if (!menu.isConnected) {
          dismissTimelineMenu?.abort();
          return;
        }
        if (event.button === 0 && !menu.contains(event.target as Node)) close();
      },
      { capture: true, signal: dismissTimelineMenu.signal },
    );
    menu.showPopover();
    const box = menu.getBoundingClientRect();
    menu.style.left =
      Math.max(8, Math.min(x, innerWidth - box.width - 8)) + "px";
    menu.style.top =
      Math.max(8, Math.min(y, innerHeight - box.height - 8)) + "px";
    menu
      .querySelector<HTMLButtonElement>("button")
      ?.focus({ preventScroll: true });
  }
  const timeline = parent.querySelector<HTMLElement>(".timeline")!;
  const width = Math.max(800, (projectDuration(p) / TICKS + 10) * session.zoom);
  timeline.style.width = width + "px";
  const ruler = document.createElement("div");
  ruler.className = "ruler";
  const step = Math.max(1, Math.ceil(70 / session.zoom));
  const spacing = step * session.zoom;
  let previousFirst = -1,
    previousLast = -1;
  function renderRuler() {
    const first = Math.max(0, Math.floor(scroll.scrollLeft / spacing) - 2);
    const last = Math.min(
      Math.ceil(width / spacing),
      Math.ceil((scroll.scrollLeft + scroll.clientWidth) / spacing) + 2,
    );
    if (first === previousFirst && last === previousLast) return;
    previousFirst = first;
    previousLast = last;
    const labels = document.createDocumentFragment();
    for (let i = first; i < last; i++) {
      const label = document.createElement("span");
      label.style.left = i * spacing + "px";
      label.textContent = i * step + "s";
      labels.append(label);
    }
    ruler.replaceChildren(labels);
  }
  scroll.addEventListener("scroll", renderRuler);
  ruler.onclick = (e) => {
    session.playhead = Math.round((e.offsetX / session.zoom) * TICKS);
  };
  timeline.append(ruler);
  const marker = document.createElement("div");
  marker.className = "playhead";
  timeline.append(marker);
  const assetsById = new Map(p.assets.map((asset) => [asset.id, asset]));
  p.tracks.forEach((track, t) => {
    const row = document.createElement("div");
    row.className = "time-track";
    row.dataset.track = String(t);
    row.setAttribute("aria-label", "Timeline track " + (t + 1));
    const label = document.createElement("span");
    label.className = "track-label";
    label.textContent = "Track " + (t + 1);
    row.append(label);
    row.onclick = (e) => {
      if (e.target !== row) return;
      session.playhead = Math.round((e.offsetX / session.zoom) * TICKS);
      session.gap = gapAt(p, t, session.playhead)
        ? { track: t, tick: session.playhead }
        : null;
      showInspector();
    };
    row.oncontextmenu = (e) => {
      if (e.target !== row) return;
      e.preventDefault();
      session.gap = {
        track: t,
        tick: Math.round((e.offsetX / session.zoom) * TICKS),
      };
      showInspector();
      const gap = gapAt(ctx.project(), t, session.gap.tick);
      if (gap) {
        const tick = session.gap.tick;
        contextMenu(
          e.clientX,
          e.clientY,
          [
            {
              label: "Delete this gap",
              action: () => {
                session.gap = null;
                ctx.commit(removeGap(ctx.project(), t, tick));
              },
            },
          ],
          row,
        );
      }
    };
    const clearDropGuide = () =>
      row.querySelector(".clip-drop-preview")?.remove();
    row.ondragover = (e) => {
      if (!e.dataTransfer?.types.includes("application/simplevideo-asset"))
        return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      timeline.querySelectorAll(".clip-drop-preview").forEach((el) => {
        if (el.parentElement !== row) el.remove();
      });
      let guide = row.querySelector<HTMLElement>(".clip-drop-preview");
      if (!guide) {
        guide = document.createElement("div");
        guide.className = "clip-drop-preview";
        row.append(guide);
      }
      const x = Math.max(0, e.clientX - row.getBoundingClientRect().left);
      guide.style.left = x + "px";
      guide.style.width =
        Math.max(3, Math.min(120, row.clientWidth - x)) + "px";
      guide.textContent = `Drop at ${(x / session.zoom).toFixed(1)} s`;
    };
    row.ondragleave = (e) => {
      if (!row.contains(e.relatedTarget as Node | null)) clearDropGuide();
    };
    row.ondrop = (e) => {
      e.preventDefault();
      e.stopPropagation();
      clearDropGuide();
      const id = e.dataTransfer?.getData("application/simplevideo-asset");
      if (!id) return;
      const a = p.assets.find((a) => a.id === id);
      if (!a || a.kind === "audio") return;
      const c = newClip(a);
      c.start = Math.max(
        0,
        Math.round(
          ((e.clientX - row.getBoundingClientRect().left) / session.zoom) *
            TICKS,
        ),
      );
      ctx.commit(edit(ctx.project(), (n) => n.tracks[t].push(c)));
    };
    const clips = document.createDocumentFragment();
    for (const c of track) {
      const node = document.createElement("div");
      node.className =
        "time-clip" + (session.selection.includes(c.id) ? " selected" : "");
      node.tabIndex = 0;
      node.dataset.clip = c.id;
      node.style.left = (c.start / TICKS) * session.zoom + "px";
      node.style.width =
        Math.max(3, (duration(c) / TICKS) * session.zoom) + "px";
      node.textContent = assetsById.get(c.assetId)!.name;
      node.title = `${node.textContent}: ${(c.start / TICKS).toFixed(2)}–${((c.start + duration(c)) / TICKS).toFixed(2)} seconds`;
      node.setAttribute("aria-label", node.title);
      const asset = assetsById.get(c.assetId)!;
      const strip = document.createElement("div");
      strip.className = "clip-thumbnails";
      for (let i = 0; i < 3; i++) {
        const img = document.createElement("img");
        img.alt = "";
        img.loading = "lazy";
        const url = new URL(ctx.url(asset.id), location.href);
        url.pathname = "/api/thumbnail";
        url.searchParams.set(
          "time",
          String((c.sourceIn + ((c.sourceOut - c.sourceIn) * i) / 3) / TICKS),
        );
        img.src = url.href;
        strip.append(img);
      }
      node.append(strip);
      if (asset.audio) {
        const svg = document.createElementNS(
          "http://www.w3.org/2000/svg",
          "svg",
        );
        svg.classList.add("clip-waveform");
        svg.setAttribute("viewBox", "0 0 200 20");
        svg.setAttribute("preserveAspectRatio", "none");
        svg.setAttribute("aria-label", "Audio waveform");
        node.append(svg);
        const url = new URL(ctx.url(asset.id), location.href);
        url.pathname = "/api/waveform";
        void fetch(url)
          .then((r) => {
            if (!r.ok) throw Error("Waveform unavailable");
            return r.json();
          })
          .then((bins: number[]) => {
            if (!node.isConnected || !bins.length) return;
            const first = Math.floor(
                (c.sourceIn / asset.duration) * bins.length,
              ),
              last = Math.ceil((c.sourceOut / asset.duration) * bins.length);
            let d = "";
            for (let i = 0; i < 100; i++) {
              const value = Math.min(
                1,
                Math.max(
                  0,
                  ...bins.slice(
                    Math.floor(first + ((last - first) * i) / 100),
                    Math.max(
                      first + 1,
                      Math.ceil(first + ((last - first) * (i + 1)) / 100),
                    ),
                  ),
                ),
              );
              d += `M${i * 2} ${10 - value * 10}V${10 + value * 10}`;
            }
            const line = document.createElementNS(svg.namespaceURI, "path");
            line.setAttribute("d", d);
            svg.append(line);
          })
          .catch(() => svg.remove());
      }
      for (const [key, label, side] of [
        ["videoFadeIn", "Video fade in", "in"],
        ["videoFadeOut", "Video fade out", "out"],
        ["audioFadeIn", "Audio fade in", "in"],
        ["audioFadeOut", "Audio fade out", "out"],
      ] as const) {
        if (key.startsWith("audio") && !asset.audio) continue;
        const handle = document.createElement("button");
        handle.className =
          "fade-handle " + (key.startsWith("audio") ? "audio" : "video");
        handle.setAttribute("aria-label", label);
        handle.title = label + " — drag to set duration";
        const value = c[key] || 0;
        const position = (ticks: number) =>
          (handle.style.left =
            (side === "in"
              ? (ticks / duration(c)) * 100
              : 100 - (ticks / duration(c)) * 100) + "%");
        position(value);
        handle.onpointerdown = (e) => {
          e.preventDefault();
          e.stopPropagation();
          handle.setPointerCapture(e.pointerId);
          const opposite =
            (c[
              key.replace(
                side === "in" ? "In" : "Out",
                side === "in" ? "Out" : "In",
              ) as keyof Clip
            ] as number) || 0;
          let next = value;
          let canceled = false;
          const esc = (event: KeyboardEvent) => {
            if (event.key === "Escape") {
              canceled = true;
              position(value);
            }
          };
          window.addEventListener("keydown", esc);
          handle.onpointermove = (event) => {
            if (canceled) return;
            next = Math.max(
              0,
              Math.min(
                duration(c) - opposite,
                Math.round(
                  value +
                    ((event.clientX - e.clientX) / session.zoom) *
                      TICKS *
                      (side === "in" ? 1 : -1),
                ),
              ),
            );
            position(next);
            handle.title = label + ": " + (next / TICKS).toFixed(2) + " s";
          };
          const finish = (event: PointerEvent) => {
            window.removeEventListener("keydown", esc);
            handle.onpointermove = null;
            handle.onpointerup = null;
            handle.onpointercancel = null;
            if (!canceled && event.type !== "pointercancel" && next !== value)
              try {
                ctx.commit(updateClip(ctx.project(), c.id, { [key]: next }));
              } catch (e) {
                ctx.error(e);
              }
          };
          handle.onpointerup = finish;
          handle.onpointercancel = finish;
        };
        node.append(handle);
      }

      for (const edge of ["left", "right"] as const) {
        const handle = document.createElement("span");
        handle.className = "trim-handle " + edge;
        handle.dataset.edge = edge;
        node.append(handle);
      }
      const openClipMenu = (x: number, y: number) => {
        session.selection = [c.id];
        session.gap = null;
        parent
          .querySelectorAll<HTMLElement>(".time-clip")
          .forEach((el) =>
            el.classList.toggle("selected", el.dataset.clip === c.id),
          );
        showInspector();
        contextMenu(
          x,
          y,
          [
            { label: "Crop", action: () => cropDialog(c, ctx) },
            { label: "Edit speed", action: () => speedDialog(c, ctx) },
            {
              label: "Cut at playhead",
              action: () =>
                ctx.commit(split(ctx.project(), session.playhead, [c.id])),
            },
            {
              label: "Duplicate",
              action: () => {
                const project = ctx.project();
                const track = project.tracks.findIndex((clips) =>
                  clips.some((clip) => clip.id === c.id),
                );
                const current = project.tracks[track]?.find(
                  (clip) => clip.id === c.id,
                );
                if (!current) throw Error("Select a clip");
                const inserted = insertClipCopies(
                  project,
                  [{ clip: current, track, offset: 0 }],
                  current.start + duration(current),
                );
                session.selection = inserted.ids;
                session.gap = null;
                ctx.commit(inserted.project);
              },
            },
            {
              label: "Delete clip",
              action: () => {
                session.selection = [];
                ctx.commit(removeClips(ctx.project(), [c.id]));
              },
            },
          ],
          node,
        );
      };
      node.oncontextmenu = (e) => {
        e.preventDefault();
        e.stopPropagation();
        openClipMenu(e.clientX, e.clientY);
      };
      node.onkeydown = (e) => {
        if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
          e.preventDefault();
          const rect = node.getBoundingClientRect();
          openClipMenu(rect.left + 15, rect.top + 20);
          return;
        }
        if (e.key === "Enter") {
          session.selection = [c.id];
          showInspector();
        }
      };
      node.onpointerdown = (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const edge = (e.target as HTMLElement).dataset.edge as
          | "left"
          | "right"
          | undefined;
        if (e.ctrlKey || e.metaKey) {
          session.selection = session.selection.includes(c.id)
            ? session.selection.filter((id) => id !== c.id)
            : [...session.selection, c.id];
          parent
            .querySelectorAll<HTMLElement>(".time-clip")
            .forEach((el) =>
              el.classList.toggle(
                "selected",
                session.selection.includes(el.dataset.clip!),
              ),
            );
          showInspector();
          return;
        }
        if (!session.selection.includes(c.id)) session.selection = [c.id];
        parent
          .querySelectorAll(".time-clip")
          .forEach((el) =>
            el.classList.toggle(
              "selected",
              session.selection.includes((el as HTMLElement).dataset.clip!),
            ),
          );
        showInspector();
        const x = e.clientX,
          y = e.clientY,
          startScrollTop = scroll.scrollTop;
        let delta = 0,
          targetTrack = t,
          cancelled = false;
        node.setPointerCapture(e.pointerId);
        const escape = (key: KeyboardEvent) => {
          if (key.key === "Escape") {
            cancelled = true;
            node.style.transform = "";
          }
        };
        window.addEventListener("keydown", escape);
        node.onpointermove = (ev) => {
          if (cancelled) return;
          delta = Math.round(((ev.clientX - x) / session.zoom) * TICKS);
          if (session.snapping)
            delta = edge
              ? snapTick(
                  (edge === "right" ? c.start + duration(c) : c.start) + delta,
                  p,
                  session.playhead,
                  session.zoom,
                  session.selection,
                ) - (edge === "right" ? c.start + duration(c) : c.start)
              : snapClipMove(
                  p,
                  session.selection,
                  delta,
                  session.playhead,
                  session.zoom,
                );
          targetTrack = Math.max(
            0,
            Math.min(
              3,
              t +
                Math.round(
                  (ev.clientY - y + scroll.scrollTop - startScrollTop) / 76,
                ),
            ),
          );
          node.style.transform = `translate(${(delta / TICKS) * session.zoom}px,${(targetTrack - t) * 76}px)`;
        };
        const finish = (ev: PointerEvent) => {
          window.removeEventListener("keydown", escape);
          node.onpointermove = null;
          node.onpointerup = null;
          node.onpointercancel = null;
          node.style.transform = "";
          if (
            cancelled ||
            ev.type === "pointercancel" ||
            (Math.abs(ev.clientX - x) < 3 && Math.abs(ev.clientY - y) < 3)
          )
            return;
          try {
            ctx.commit(
              edge
                ? trim(
                    ctx.project(),
                    c.id,
                    edge,
                    (edge === "left" ? c.start : c.start + duration(c)) + delta,
                  )
                : moveClips(
                    ctx.project(),
                    session.selection,
                    delta,
                    targetTrack - t,
                  ),
            );
          } catch (e) {
            ctx.error(e);
          }
        };
        node.onpointerup = finish;
        node.onpointercancel = finish;
      };
      clips.append(node);
    }
    row.append(clips);
    timeline.append(row);
  });
  const music = document.createElement("div");
  music.className = "music-lane";
  music.textContent = p.music
    ? `♫ Music · ${(p.music.start / TICKS).toFixed(1)}–${((p.music.start + p.music.sourceOut - p.music.sourceIn) / TICKS).toFixed(1)} s`
    : "♫ Music lane · add a file in Sound and music";
  if (p.music) {
    const m = p.music,
      length = m.sourceOut - m.sourceIn,
      bar = document.createElement("div");
    bar.className = "music-clip";
    bar.style.left = (m.start / TICKS) * session.zoom + "px";
    bar.style.width = (length / TICKS) * session.zoom + "px";
    bar.textContent = "♫ " + p.assets.find((a) => a.id === m.assetId)!.name;
    music.append(bar);
    for (const [key, label] of [
      ["audioFadeIn", "Music fade in"],
      ["audioFadeOut", "Music fade out"],
    ] as const) {
      const h = document.createElement("button");
      h.className = "fade-handle audio";
      h.setAttribute("aria-label", label);
      h.title = label;
      h.style.left =
        (key === "audioFadeIn"
          ? ((m[key] || 0) / length) * 100
          : 100 - ((m[key] || 0) / length) * 100) + "%";
      h.onpointerdown = (e) => {
        e.stopPropagation();
        e.preventDefault();
        h.setPointerCapture(e.pointerId);
        let next = m[key] || 0;
        h.onpointermove = (ev) => {
          next = Math.max(
            0,
            Math.min(
              length -
                (m[key === "audioFadeIn" ? "audioFadeOut" : "audioFadeIn"] ||
                  0),
              Math.round(
                (m[key] || 0) +
                  ((ev.clientX - e.clientX) / session.zoom) *
                    TICKS *
                    (key === "audioFadeIn" ? 1 : -1),
              ),
            ),
          );
          h.style.left =
            (key === "audioFadeIn"
              ? (next / length) * 100
              : 100 - (next / length) * 100) + "%";
        };
        h.onpointerup = () => {
          h.onpointermove = null;
          ctx.commit({ ...ctx.project(), music: { ...m, [key]: next } });
        };
        h.onpointercancel = () => {
          h.onpointermove = null;
          h.style.left =
            (key === "audioFadeIn"
              ? ((m[key] || 0) / length) * 100
              : 100 - ((m[key] || 0) / length) * 100) + "%";
        };
      };
      bar.append(h);
    }
  }
  timeline.append(music);
  function showInspector() {
    const area = parent.querySelector(".inspector")!;
    area.replaceChildren();
    const gap =
      session.gap && gapAt(ctx.project(), session.gap.track, session.gap.tick);
    if (gap && session.gap) {
      const g = session.gap;
      const text = document.createElement("p");
      text.textContent = `Gap ${(gap.start / TICKS).toFixed(2)}–${(gap.end / TICKS).toFixed(2)} s · Only track ${g.track + 1} will move.`;
      area.append(text);
      btn(area, "Delete this gap", () => {
        ctx.commit(removeGap(ctx.project(), g.track, g.tick));
        session.gap = null;
      });
    }
    const c = ctx
      .project()
      .tracks.flat()
      .find((c) => c.id === session.selection[0]);
    if (!c) {
      const hint = document.createElement("p");
      hint.textContent =
        "Select a clip to crop, trim, change speed or framing. Ctrl-click selects multiple clips. Ctrl+C copies the selection and Ctrl+V pastes it at the playhead. Drag with Hand; use Move in the preview. Right-click a clip to duplicate it or a gap to close it.";
      area.append(hint);
      return;
    }
    const title = document.createElement("h2");
    title.textContent = "Selected clip";
    area.append(title);
    const colors = document.createElement("fieldset");
    colors.className = "color-controls";
    const legend = document.createElement("legend");
    legend.textContent = "Color correction";
    colors.append(legend);
    area.append(colors);
    const currentColor = () => ({
      ...neutralColor,
      ...(colorDrafts.get(c.id) ?? c.color),
    });
    for (const [key, label, min, max, step] of [
      ["exposure", "Exposure (stops)", -2, 2, 0.1],
      ["contrast", "Contrast", -100, 100, 1],
      ["saturation", "Saturation (%)", 0, 200, 1],
      ["temperature", "White balance (cool / warm)", -100, 100, 1],
    ] as const) {
      const commit = (value: number) => {
        ctx.commit(
          updateClip(ctx.project(), c.id, {
            color: { ...currentColor(), [key]: value },
          }),
        );
      };
      const control = document.createElement("div");
      control.className = "color-control";
      colors.append(control);
      const number = field(
        control,
        label,
        currentColor()[key],
        commit,
        String(step),
      );
      const numberLabel = number.parentElement as HTMLLabelElement;
      number.id = `color-${c.id}-${key}`;
      numberLabel.htmlFor = number.id;
      control.append(number);
      number.min = String(min);
      number.max = String(max);
      const slider = document.createElement("input");
      slider.type = "range";
      slider.min = String(min);
      slider.max = String(max);
      slider.step = String(step);
      slider.value = String(currentColor()[key]);
      slider.setAttribute("aria-label", label + " slider");
      slider.oninput = () => {
        number.value = slider.value;
        invalidatePreview();
        colorDrafts.set(c.id, {
          ...currentColor(),
          [key]: Number(slider.value),
        });
      };
      slider.onchange = () => {
        try {
          commit(Number(slider.value));
        } catch (e) {
          ctx.error(e);
        }
      };
      control.append(slider);
    }
    const compare = btn(colors, "Show original", () => {
      invalidatePreview();
      originalClip = originalClip === c.id ? "" : c.id;
      compare.textContent = originalClip ? "Show corrected" : "Show original";
      compare.setAttribute("aria-pressed", String(!!originalClip));
    });
    compare.setAttribute("aria-pressed", "false");
    btn(colors, "Reset color", () =>
      ctx.commit(
        updateClip(ctx.project(), c.id, { color: { ...neutralColor } }),
      ),
    );
    const copy = btn(colors, "Copy color", () => {
      copiedColor = { ...currentColor() };
      paste.disabled = false;
      copy.textContent = "Color copied";
    });
    const paste = btn(colors, "Paste color", () => {
      if (copiedColor)
        ctx.commit(
          updateClip(ctx.project(), c.id, { color: { ...copiedColor } }),
        );
    });
    paste.disabled = !copiedColor;
    for (const [key, label] of [
      ["videoFadeIn", "Video fade in (seconds)"],
      ["videoFadeOut", "Video fade out (seconds)"],
      ["audioFadeIn", "Audio fade in (seconds)"],
      ["audioFadeOut", "Audio fade out (seconds)"],
    ] as const)
      field(area, label, (c[key] || 0) / TICKS, (v) =>
        ctx.commit(
          updateClip(ctx.project(), c.id, { [key]: Math.round(v * TICKS) }),
        ),
      );

    field(area, "Start (seconds)", c.start / TICKS, (v) =>
      ctx.commit(
        moveClips(
          ctx.project(),
          session.selection,
          Math.round(v * TICKS) - c.start,
          0,
        ),
      ),
    );
    field(area, "Trim end (seconds)", (c.start + duration(c)) / TICKS, (v) =>
      ctx.commit(trim(ctx.project(), c.id, "right", Math.round(v * TICKS))),
    );
    field(area, "Trim start (seconds)", c.start / TICKS, (v) =>
      ctx.commit(trim(ctx.project(), c.id, "left", Math.round(v * TICKS))),
    );
    const speed = document.createElement("select");
    speed.setAttribute("aria-label", "Edit speed");
    for (const v of [0.25, 0.5, 1, 1.5, 2])
      speed.add(new Option(v + "×", String(v), false, v === c.speed));
    speed.onchange = () => {
      try {
        ctx.commit(
          updateClip(ctx.project(), c.id, { speed: Number(speed.value) }),
        );
      } catch (e) {
        ctx.error(e);
      }
    };
    const l = document.createElement("label");
    l.textContent = "Edit speed";
    l.append(speed);
    area.append(l);
    btn(area, "Crop", () => cropDialog(c, ctx));

    field(area, "Position X", c.transform.x, (v) =>
      ctx.commit(
        updateClip(ctx.project(), c.id, {
          transform: { ...c.transform, x: v },
        }),
      ),
    );
    field(area, "Position Y", c.transform.y, (v) =>
      ctx.commit(
        updateClip(ctx.project(), c.id, {
          transform: { ...c.transform, y: v },
        }),
      ),
    );
    field(area, "Scale", c.transform.scale, (v) =>
      ctx.commit(
        updateClip(ctx.project(), c.id, {
          transform: { ...c.transform, scale: v },
        }),
      ),
    );
  }
  showInspector();
  scroll.scrollTop = session.trackScrollTop;
  scroll.scrollLeft = session.trackScrollLeft;
  renderRuler();
  const trackFit = new ResizeObserver(() => {
    renderRuler();
    (parent as HTMLElement).style.setProperty(
      "--timeline-height",
      32 + 76 * 2 + scroll.offsetHeight - scroll.clientHeight + "px",
    );
  });
  trackFit.observe(scroll);
  return () => {
    trackFit.disconnect();
    scroll.removeEventListener("scroll", renderRuler);
  };
}
function speedDialog(c: Clip, ctx: Context) {
  const d = document.createElement("dialog");
  d.setAttribute("aria-label", "Edit speed");
  d.innerHTML =
    '<h2>Edit speed</h2><p>Source audio stays audible and changes pitch with speed. Slower clips need enough space on this track.</p><label>Speed<select aria-label="Clip speed"></select></label><p role="alert"></p>';
  const select = d.querySelector("select")!;
  for (const value of [0.25, 0.5, 1, 1.5, 2])
    select.add(
      new Option(value + "×", String(value), false, value === c.speed),
    );
  btn(d, "Apply", () => {
    try {
      ctx.commit(
        updateClip(ctx.project(), c.id, { speed: Number(select.value) }),
      );
      d.close();
      d.remove();
    } catch (e) {
      d.querySelector("[role=alert]")!.textContent = (e as Error).message;
    }
  });
  btn(d, "Cancel", () => {
    d.close();
    d.remove();
  });
  d.oncancel = () => d.remove();
  document.body.append(d);
  d.showModal();
}
export function mountSound(parent: Element, ctx: Context) {
  const p = ctx.project();
  parent.addEventListener("editor-error", ((e: CustomEvent) =>
    ctx.error(e.detail)) as EventListener);
  parent.classList.add("sound-workstation");
  parent.innerHTML =
    '<div class="sound-heading"><h1>Sound and music</h1><p>A safe mix level keeps loud overlaps from clipping. Speed changes also change pitch.</p></div><div class="sound-preview"></div><div class="sound-settings"></div>';
  mountPreview(parent.querySelector(".sound-preview")!, p, ctx.url);
  parent = parent.querySelector(".sound-settings")!;
  for (const c of p.tracks.flat()) {
    const a = p.assets.find((a) => a.id === c.assetId)!;
    if (!a.audio) continue;
    const row = document.createElement("article");
    row.className = "sound-row";
    const name = document.createElement("strong");
    name.textContent = `${a.name} · ${(c.start / TICKS).toFixed(2)}–${((c.start + duration(c)) / TICKS).toFixed(2)} s`;
    row.append(name);
    volume(row, "Volume %", c.volume, (v) =>
      ctx.commit(updateClip(p, c.id, { volume: v }, false)),
    );
    btn(row, c.muted ? "Unmute" : "Mute", () =>
      ctx.commit(updateClip(p, c.id, { muted: !c.muted }, false)),
    );
    parent.append(row);
  }
  const select = document.createElement("select");
  select.setAttribute("aria-label", "Background music");
  select.add(new Option("Choose background music", ""));
  for (const a of p.assets.filter((a) => a.audio))
    select.add(new Option(a.name, a.id, false, p.music?.assetId === a.id));
  select.onchange = () => {
    const a = p.assets.find((a) => a.id === select.value);
    if (a)
      ctx.commit({
        ...p,
        music: {
          assetId: a.id,
          start: 0,
          sourceIn: 0,
          sourceOut: a.duration,
          volume: 1,
          muted: false,
        },
      });
  };
  const label = document.createElement("label");
  label.textContent = "Background music";
  label.append(select);
  parent.append(label);
  if (p.music) {
    const m = p.music;
    const change = (patch: Partial<typeof m>) =>
      ctx.commit({ ...p, music: { ...m, ...patch } });
    field(parent, "Music start (seconds)", m.start / TICKS, (v) =>
      change({ start: Math.round(v * TICKS) }),
    );
    field(parent, "Music source in (seconds)", m.sourceIn / TICKS, (v) =>
      change({ sourceIn: Math.round(v * TICKS) }),
    );
    if (m.loop) {
      const note = document.createElement("p");
      note.textContent =
        "Music repeats to the source out time, including beyond the original MP3 length.";
      parent.append(note);
    }
    field(parent, "Music source out (seconds)", m.sourceOut / TICKS, (v) =>
      change({ sourceOut: Math.round(v * TICKS) }),
    );
    volume(parent, "Music volume %", m.volume, (v) => change({ volume: v }));
    field(
      parent,
      "Music fade in (seconds)",
      (m.audioFadeIn || 0) / TICKS,
      (v) => change({ audioFadeIn: Math.round(v * TICKS) }),
    );
    field(
      parent,
      "Music fade out (seconds)",
      (m.audioFadeOut || 0) / TICKS,
      (v) => change({ audioFadeOut: Math.round(v * TICKS) }),
    );
    btn(parent, m.muted ? "Unmute music" : "Mute music", () =>
      change({ muted: !m.muted }),
    );
    btn(parent, "Fit music to video", () => {
      const end = Math.max(
        0,
        ...p.tracks.flat().map((c) => c.start + duration(c)),
      );
      if (end <= m.start) throw Error("Music starts after the video ends");
      change({ sourceOut: Math.min(m.sourceOut, m.sourceIn + end - m.start) });
    });
    btn(parent, "Remove music", () => ctx.commit({ ...p, music: null }));
  }
}
