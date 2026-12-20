import { mountCaptions } from "./caption-ui";
import {
  DEFAULT_CAPTION_STYLE,
  isCaptions,
  type CaptionSource,
  type Captions,
} from "./captions";
import { mountFullscreen } from "./fullscreen";
import { setStartBackground } from "./start-background";
import { prepareDragPreview } from "./drag-preview";
import { icon } from "./icons";
import { buildSlideshow } from "./slideshow";
import { mountSlideshow } from "./slideshow-ui";
import { isBeatGrid, type BeatGrid } from "./slideshow-beats";
import {
  updatePreviewProject,
  stopPreviewPreparation,
  resetPreviewPreparation,
} from "./preview-cache";
import { brand } from "./brand";
import { session } from "./session";
import { mountEditor, mountSound } from "./editor";
import { mountExport } from "./export";
import { mountConverter } from "./converter";
import "./style.css";
import { mountPreview, releasePreview } from "./preview";
import {
  History,
  arrange,
  newClip,
  TICKS,
  duration,
  type Project,
  type Asset,
  edit,
  updateClip,
  removeClips,
  removeAsset,
  insertClipCopies,
} from "./core";
const app = document.querySelector<HTMLDivElement>("#app")!;
const token = document.querySelector<HTMLMetaElement>(
  "meta[name=app-token]",
)!.content;
let mediaHidden = false;
let history: History | null = null,
  folder = "",
  tab = "Import files",
  status = "Saved",
  errors: string[] = [],
  selected = "",
  savedRevision = 0,
  pendingImports = 0,
  missingIds = [] as string[],
  importRequest: XMLHttpRequest | null = null,
  cancelImports = false,
  saveTimer: ReturnType<typeof setTimeout>,
  firstDirty = 0,
  saveRetries = 0,
  dragged: { asset?: string; clip?: string } | null = null;
async function api(
  endpoint: string,
  body?: unknown,
  query = "",
  signal?: AbortSignal,
) {
  const r = await fetch(
    `/api/${endpoint}${history ? "?project=" + history.project.id + (query ? "&" + query : "") : query ? "?" + query : ""}`,
    {
      method: body === undefined ? "GET" : "POST",
      signal,
      headers: {
        "x-app-token": token,
        ...(body instanceof File ? {} : { "Content-Type": "application/json" }),
      },
      body:
        body === undefined
          ? undefined
          : body instanceof File
            ? body
            : JSON.stringify(body),
    },
  );
  const data = await r.json();
  if (!r.ok) throw Error(data.error);
  return data;
}
const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
function button(
  label: string,
  action: () => void | Promise<void>,
  parent: Element = app,
) {
  const b = document.createElement("button");
  b.textContent = label;
  b.onclick = async () => {
    try {
      await action();
    } catch (e) {
      fail(e);
    }
  };
  parent.append(b);
  return b;
}
function mountNotice() {
  const notice = app.querySelector<HTMLElement>(".notice")!;
  if (!errors.length) return;
  const messages = document.createElement("div");
  messages.className = "notice-messages";
  errors.forEach((message, index) => {
    if (index) messages.append(document.createElement("br"));
    messages.append(document.createTextNode(message));
  });
  notice.append(messages);
  button(
    "Got it!",
    () => {
      errors = [];
      notice.replaceChildren();
    },
    notice,
  );
}
function fail(e: unknown) {
  const message = (e as Error).message;
  if (!history) {
    const box = document.createElement("p");
    box.role = "alert";
    box.textContent = message;
    app.querySelector("main")?.append(box);
    return;
  }
  errors.push(message);
  render();
}
async function chooseFolder(initial = ""): Promise<string | null> {
  return new Promise((resolve) => {
    const d = document.createElement("dialog");
    document.body.append(d);
    let current = initial;
    async function show(next: string) {
      try {
        const listing = await api(
          "folders",
          undefined,
          "path=" + encodeURIComponent(next),
        );
        current = listing.path;
        d.innerHTML = `<h2>Choose a folder</h2><label>Folder path<input id="folder-path" value="${esc(current)}"></label><div class="folders"></div><footer></footer>`;
        const list = d.querySelector(".folders")!;
        button("↑ Parent folder", () => show(listing.parent), list);
        for (const name of listing.folders)
          button("📁 " + name, () => show(current + "/" + name), list);
        button(
          "Go to path",
          () => show(d.querySelector<HTMLInputElement>("input")!.value),
          d.querySelector("footer")!,
        );
        button(
          "Choose this folder",
          () => {
            d.close();
            d.remove();
            resolve(current);
          },
          d.querySelector("footer")!,
        ).classList.add("folder-confirm");
        button(
          "Cancel",
          () => {
            d.close();
            d.remove();
            resolve(null);
          },
          d.querySelector("footer")!,
        );
      } catch (e) {
        alert((e as Error).message);
      }
    }
    d.oncancel = () => {
      d.remove();
      resolve(null);
    };
    d.showModal();
    void show(initial);
  });
}
async function chooseProjectFolder(): Promise<string | null> {
  const folder = await new Promise<string | null | undefined>((resolve) => {
    const dialog = document.createElement("dialog");
    dialog.className = "recent-projects-dialog";
    dialog.setAttribute("aria-label", "Open project");
    dialog.innerHTML = `<h2>Open project</h2><p>Pick up where you left off, or choose another project folder.</p><div class="recent-projects" aria-label="Recent projects"></div><p role="status">Loading recent projects…</p><footer></footer>`;
    const finish = (value: string | null | undefined) => {
      dialog.close();
      dialog.remove();
      resolve(value);
    };
    button(
      "Choose folder",
      () => finish(undefined),
      dialog.querySelector("footer")!,
    );
    button("Cancel", () => finish(null), dialog.querySelector("footer")!);
    dialog.oncancel = () => finish(null);
    document.body.append(dialog);
    dialog.showModal();
    void api("recent-projects")
      .then((projects: { name: string; folder: string }[]) => {
        if (!dialog.isConnected) return;
        const list = dialog.querySelector(".recent-projects")!;
        for (const project of projects.slice(0, 3)) {
          const choice = button("", () => finish(project.folder), list);
          choice.setAttribute("aria-label", "Open " + project.name);
          const name = document.createElement("strong");
          name.textContent = project.name;
          const path = document.createElement("small");
          path.textContent = project.folder;
          choice.append(name, path);
        }
        dialog.querySelector('[role="status"]')!.textContent = projects.length
          ? ""
          : "No recent projects yet.";
      })
      .catch(() => {
        if (dialog.isConnected)
          dialog.querySelector('[role="status"]')!.textContent =
            "Recent projects are unavailable. Choose a folder to open a project.";
      });
  });
  return folder === undefined ? chooseFolder() : folder;
}
function activate(data: {
  project: Project;
  folder: string;
  recovery: Project | null;
  missing?: string[];
  backupAvailable?: boolean;
}) {
  if (data.backupAvailable) {
    const d = document.createElement("dialog");
    d.setAttribute("aria-label", "Recover project from backup");
    const heading = document.createElement("h2");
    heading.textContent = "Recover " + data.project.name + " from backup?";
    const explanation = document.createElement("p");
    explanation.textContent =
      "The main project file is missing or unreadable. A valid backup is available. Restoring it preserves the unreadable file separately and keeps your media and backup.";
    const error = document.createElement("p");
    error.role = "alert";
    d.append(heading, explanation, error);
    const restore = button(
      "Restore backup",
      async () => {
        restore.disabled = true;
        cancel.disabled = true;
        try {
          const result = await api(
            "restore-backup",
            { revision: data.project.revision },
            "project=" + encodeURIComponent(data.project.id),
          );
          d.close();
          d.remove();
          activate(result);
        } catch (e) {
          error.textContent = (e as Error).message;
          restore.disabled = false;
          cancel.disabled = false;
        }
      },
      d,
    );
    const cancel = button(
      "Cancel",
      () => {
        d.close();
        d.remove();
      },
      d,
    );
    d.oncancel = (e) => {
      if (restore.disabled) e.preventDefault();
      else d.remove();
    };
    document.body.append(d);
    d.showModal();
    return;
  }
  history = new History(data.project);
  folder = data.folder;
  missingIds = data.missing || [];
  savedRevision = data.project.revision;
  status = "Saved";
  session.selection = [];
  session.playhead = 0;
  session.trackScrollTop = 0;
  session.trackScrollLeft = 0;
  session.playing = false;
  tab = "Import files";
  errors = [];
  render();
  if (data.recovery) {
    const d = document.createElement("dialog");
    d.setAttribute("aria-label", "Recover unsaved work");
    const heading = document.createElement("h2");
    heading.textContent =
      "Restore unsaved work for " + data.recovery.name + "?";
    d.append(heading);
    button(
      "Restore unsaved work",
      () => {
        history!.project = data.recovery!;
        status = "Unsaved changes";
        d.close();
        d.remove();
        render();
      },
      d,
    );
    button(
      "Discard recovery",
      async () => {
        await api("discard-recovery", {});
        d.close();
        d.remove();
      },
      d,
    );
    button(
      "Keep saved project",
      () => {
        d.close();
        d.remove();
      },
      d,
    );
    d.oncancel = () => d.remove();
    document.body.append(d);
    d.showModal();
  }
}
function updateSaveStatus() {
  const el = app.querySelector("header [role=status]");
  if (el) {
    el.textContent = status;
    el.setAttribute("title", status);
  }
}
async function save() {
  if (!history) return;
  const p = structuredClone(history.project);
  status = "Saving…";
  updateSaveStatus();
  try {
    await api("save", p);
    saveRetries = 0;
    savedRevision = Math.max(savedRevision, p.revision);
    status = pendingImports
      ? `Copying media (${pendingImports} remaining) · Saved edits`
      : history.project.revision === savedRevision
        ? "Saved"
        : "Unsaved changes";
  } catch (e) {
    status = "Save failed — Retry save";
    const message = (e as Error).message;
    errors.push(message);
    if (
      saveRetries < 3 &&
      /EBUSY|EAGAIN|EMFILE|ENFILE|ECONNRESET|network|fetch/i.test(message)
    ) {
      const delay = 500 * 2 ** saveRetries++;
      setTimeout(() => {
        if (history?.project.id === p.id) void save();
      }, delay);
    }
    render();
  }
  updateSaveStatus();
}
function changed() {
  if (!history) return;
  status = "Unsaved changes";
  void api("recovery", history.project).catch((e) => {
    errors.push("Recovery write failed: " + e.message);
    render();
  });
  clearTimeout(saveTimer);
  if (!firstDirty) firstDirty = Date.now();
  saveTimer = setTimeout(
    () => {
      firstDirty = 0;
      void save();
    },
    Math.max(0, Math.min(1000, 5000 - (Date.now() - firstDirty))),
  );
  render();
}
async function importFiles(files: FileList | File[]) {
  if (pendingImports) {
    errors.push(
      "Wait for the current imports to finish before importing more files.",
    );
    render();
    return;
  }
  if (history!.project.slideshow) {
    const candidates = Array.from(files);
    const images = candidates.filter((f) =>
      /\.(png|jpe?g|avif)$/i.test(f.name),
    );
    const music = candidates.filter((f) => /\.mp3$/i.test(f.name));
    if (
      images.length + music.length !== candidates.length ||
      music.length > 1 ||
      images.length +
        history!.project.assets.filter((a) => a.kind === "image").length >
        100
    ) {
      errors.push(
        "Choose up to 100 images total (AVIF, JPEG, PNG) and one MP3 per import. No files in this batch were imported.",
      );
      render();
      return;
    }
  }
  pendingImports = files.length;
  cancelImports = false;
  for (const file of Array.from(files)) {
    if (cancelImports) break;
    status = "Copying media: " + file.name;
    render();
    try {
      const settings = history!.project.slideshow;
      const analyzeMusic =
        (settings?.beatSync || settings?.flash || settings?.shake) &&
        /\.mp3$/i.test(file.name);
      const { beatGrid, ...asset } = await new Promise<
        Asset & { beatGrid?: BeatGrid }
      >((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        importRequest = xhr;
        xhr.open(
          "POST",
          `/api/import?project=${history!.project.id}&name=${encodeURIComponent(file.name)}${analyzeMusic ? "&slideshowBeats=1" : ""}`,
        );
        xhr.setRequestHeader("x-app-token", token);
        if (history!.project.slideshow?.photoGrid && /\.mp3$/i.test(file.name))
          xhr.setRequestHeader("x-slideshow-outro", "1");
        xhr.upload.onprogress = (e) => {
          status =
            analyzeMusic && e.loaded === e.total
              ? "Analyzing music…"
              : e.lengthComputable
                ? `Copying ${file.name}: ${Math.round((e.loaded / e.total) * 100)}%`
                : `Copying ${file.name}`;
          updateSaveStatus();
        };
        xhr.onload = () => {
          try {
            const data = JSON.parse(xhr.responseText);
            if (xhr.status >= 400) reject(Error(data.error));
            else resolve(data);
          } catch (e) {
            reject(e);
          }
        };
        xhr.onerror = () =>
          reject(
            Error("Local transfer failed. Try importing this file again."),
          );
        xhr.onabort = () =>
          reject(Error("Import canceled. You can retry this file."));
        xhr.send(file);
      });
      let next = {
        ...history!.project,
        assets: [...history!.project.assets, asset],
      };
      if (next.slideshow) {
        if (
          asset.kind !== "image" &&
          (asset.kind !== "audio" || !/\.mp3$/i.test(asset.name))
        )
          throw Error("Choose a still image or an audio-only MP3");
        if (asset.kind === "audio")
          next.slideshow = {
            ...next.slideshow,
            musicId: asset.id,
            beatGrid: isBeatGrid(beatGrid) ? beatGrid : undefined,
          };
        next = buildSlideshow(next);
        if (asset.kind === "audio" && next.captions?.source === "music")
          next.captions = { ...next.captions, words: [] };
      }
      history!.commit(next);
      changed();
    } catch (e) {
      errors.push(`${file.name}: ${(e as Error).message}`);
    } finally {
      pendingImports--;
    }
  }
  pendingImports = 0;
  importRequest = null;
  await save();
  render();
}
function addAsset(id: string, track: number, index?: number) {
  const p = history!.project;
  const a = p.assets.find((a) => a.id === id)!;
  if (a.kind === "audio")
    throw Error("Choose this asset as background music in Sound and music.");
  if (tab === "Import files")
    history!.commit(
      arrange(p, newClip(a), track, index ?? p.tracks[track].length),
    );
  else {
    const c = newClip(a);
    c.start = Math.round(session.playhead);
    history!.commit(edit(p, (n) => n.tracks[track].push(c)));
  }

  changed();
}
function moveClip(id: string, track: number, index: number) {
  const p = history!.project,
    c = p.tracks.flat().find((c) => c.id === id)!;
  history!.commit(arrange(p, c, track, index));
  changed();
}
let disposeTimeline: (() => void) | undefined;
function start() {
  disposeTimeline?.();
  disposeTimeline = undefined;
  setStartBackground(true);
  app.ondrop = null;
  app.ondragover = null;
  releasePreview();
  void stopPreviewPreparation();
  app.classList.remove("editor-mode", "sound-mode");
  app.innerHTML = `<header><span class="brand">${brand}</span><span>Local by design</span></header><main class="welcome"><div class="eyebrow">YOUR FOOTAGE. YOUR COMPUTER.</div><h1>A small space for<br>your next story.</h1><p>Arrange your footage into a rough sequence. Everything stays on this computer.</p><div class="start-actions"></div></main>`;
  const actions = app.querySelector(".start-actions")!;
  button("＋ New project", setup, actions);
  button(
    "Open project",
    async () => {
      const f = await chooseProjectFolder();
      if (f) activate(await api("open", { folder: f }));
    },
    actions,
  );
  button("Only convert video filetype", converter, actions);
  void api("recoveries")
    .then((list) => {
      if (!actions.isConnected) return;
      for (const r of list) {
        const box = document.createElement("div");
        box.className = "recovery-card";
        button(
          "Restore unsaved work · " + r.name,
          async () => activate(await api("open", { folder: r.folder })),
          box,
        );
        const time = document.createElement("small");
        time.textContent = new Date(r.time).toLocaleString();
        box.append(time);
        app.querySelector("main")?.append(box);
      }
    })
    .catch(() => {});
}
function setup() {
  setStartBackground(true);
  app.innerHTML = `<header class="brand">${brand}<span class="brand-context">New project</span></header><main class="setup"><h1>Make room for your story.</h1><p>1 · Choose a shape</p><div class="ratios"></div><div id="details"></div></main>`;
  const presets: Record<string, [number, number][]> = {
    "16:9": [
      [1280, 720],
      [1920, 1080],
    ],
    "9:16": [
      [720, 1280],
      [1080, 1920],
    ],
    "1:1": [
      [720, 720],
      [1080, 1080],
    ],
    "4:3": [
      [960, 720],
      [1440, 1080],
    ],
    "3:4": [
      [720, 960],
      [1080, 1440],
    ],
    "3:2": [
      [1080, 720],
      [1620, 1080],
    ],
    "2:3": [
      [720, 1080],
      [1080, 1620],
    ],
  };
  for (const [ratio, sizes] of Object.entries(presets)) {
    const b = button(
      ratio,
      () => {
        const details = app.querySelector("#details")!;
        details.innerHTML = `<p>2 · Choose resolution</p><select aria-label="Resolution">${sizes.map(([w, h], i) => `<option value="${i}" ${i === 1 ? "selected" : ""}>${w} × ${h}</option>`).join("")}</select><p>3 · Name and save folder</p><label>Project name<input id="name" maxlength="120" placeholder="My next story"></label>`;
        button(
          "Choose folder and create",
          async () => {
            const name = app
              .querySelector<HTMLInputElement>("#name")!
              .value.trim();
            if (!name) throw Error("Enter a project name");
            const f = await chooseFolder();
            if (!f) return;
            const [width, height] =
              sizes[Number(details.querySelector("select")!.value)];
            chooseWorkstation(
              await api("create", { folder: f, name, width, height }),
            );
          },
          details,
        );
      },
      app.querySelector(".ratios")!,
    );
    b.innerHTML = `<span class="shape" style="aspect-ratio:${ratio.replace(":", "/")}"></span>${ratio}`;
  }
  button("Back", start, app.querySelector("main")!);
}
function chooseWorkstation(data: Parameters<typeof activate>[0]) {
  setStartBackground(true);
  app.innerHTML = `<header class="brand">${brand}</header><main class="setup"><h1>Choose your workstation</h1><p>Your project folder is ready. How would you like to create your video?</p><div class="start-actions"></div></main>`;
  const actions = app.querySelector(".start-actions")!;
  button("Normal editor", () => activate(data), actions);
  button(
    "Images to video edit",
    () => {
      data.project.slideshow = { seconds: 2, selected: [] };
      activate(data);
      history!.commit(buildSlideshow(history!.project));
      changed();
    },
    actions,
  );
}
function converter() {
  mountConverter(app, start, api, chooseFolder, token);
}
let subtitleRequest: { id: string; abort: AbortController } | undefined;
let subtitleNotice: { id: string; text: string } | undefined;
function captionControls(parent: Element, p: Project, busy = false) {
  mountCaptions(parent, p, {
    pending: subtitleRequest?.id === p.id,
    status: subtitleNotice?.id === p.id ? subtitleNotice.text : "",
    busy: busy || !!subtitleRequest,
    commit: (captions) => {
      if (history?.project.id !== p.id) return;
      history.commit({ ...history.project, captions });
      changed();
    },
    cancel: () => subtitleRequest?.id === p.id && subtitleRequest.abort.abort(),
    generate: (options) => void generateSubtitles(options),
  });
}

async function generateSubtitles(options: {
  source: CaptionSource;
  language: "auto" | "de" | "en";
}) {
  const project = history?.project;
  if (!project || subtitleRequest) return;
  const request = { id: project.id, abort: new AbortController() };
  subtitleRequest = request;
  subtitleNotice = undefined;
  render();
  try {
    const data = await api(
      "auto-subtitles",
      { project, ...options },
      "",
      request.abort.signal,
    );
    if (!history || history.project.id !== project.id) return;
    if (history.project.revision !== project.revision) {
      subtitleNotice = {
        id: project.id,
        text: "The project changed. Generate subtitles again to match the current edit.",
      };
      return;
    }
    const captions: unknown = {
      source: options.source,
      style: project.captions?.style ?? DEFAULT_CAPTION_STYLE,
      words: data.words,
    };
    if (!isCaptions(captions)) throw Error("Unexpected subtitle data.");
    if (!captions.words.length) {
      subtitleNotice = {
        id: project.id,
        text: "No speech was recognized. Try a clearer recording or choose the audio language.",
      };
      return;
    }
    history.commit({ ...history.project, captions });
    subtitleNotice = {
      id: project.id,
      text: `Subtitles added (${captions.words.length} words).`,
    };
    changed();
  } catch (e) {
    subtitleNotice = {
      id: project.id,
      text: request.abort.signal.aborted
        ? "Subtitle generation canceled."
        : (e as Error).message,
    };
  } finally {
    if (subtitleRequest === request) subtitleRequest = undefined;
    if (history?.project.id === project.id) render();
  }
}

function render() {
  disposeTimeline?.();
  disposeTimeline = undefined;
  if (!history) {
    start();
    if (errors.length) alert(errors.pop());
    return;
  }
  setStartBackground(false);
  const p = history.project;
  updatePreviewProject(
    p,
    (id) => `/api/media?project=${p.id}&asset=${id}&token=${token}`,
  );
  if (p.slideshow) {
    renderSlideshow();
    return;
  }
  const previousTab = app
    .querySelector(".tab-indicator")
    ?.getBoundingClientRect();
  app.classList.toggle("sound-mode", tab === "Sound and music");
  app.classList.toggle("editor-mode", tab === "Cut and edit");
  app.innerHTML = `<header class="editor-header"><span class="brand">${brand}</span><div class="project-identity"><span>Project name:</span><strong title="${esc(p.name)}">${esc(p.name)}</strong></div><div class="project-save-status"><span class="status-caption">Project</span><span role="status" title="${esc(status)}">${esc(status)}</span></div><nav aria-label="Editor workstations"></nav><div id="history"></div></header><div class="notice" role="alert"></div><main class="workspace"><aside id="media-sidebar"><button class="media-toggle" aria-label="Toggle media sidebar" aria-controls="media-sidebar" title="Hide your media"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m14 6-6 6 6 6"/></svg></button><h2>Your media</h2><p>Import files, then add them to a track.</p><label class="file-label">＋ Import files<input id="files" type="file" multiple accept=".avif,.jpg,.jpeg,.png,.mp4,.webm,.mkv,.mp3,.wav,.ogg,.m4a"></label><div id="assets"></div></aside><section id="work"></section></main><footer class="editor-footer">${p.width} × ${p.height} · 30 fps <span>${esc(folder)}</span><span>Ctrl+Z Undo · Ctrl+S Save</span></footer>`;
  mountNotice();
  const workspace = app.querySelector<HTMLElement>(".workspace")!;
  const sidebar = app.querySelector<HTMLElement>("#media-sidebar")!;
  const toggleMedia = app.querySelector<HTMLButtonElement>(".media-toggle")!;
  function updateSidebar() {
    if (mediaHidden) workspace.insertBefore(toggleMedia, sidebar);
    else sidebar.prepend(toggleMedia);
    toggleMedia.title = mediaHidden ? "Show your media" : "Hide your media";
    workspace.classList.toggle("media-hidden", mediaHidden);
    sidebar.inert = mediaHidden;
    sidebar.setAttribute("aria-hidden", String(mediaHidden));
    toggleMedia.setAttribute("aria-expanded", String(!mediaHidden));
  }
  updateSidebar();
  toggleMedia.onclick = () => {
    mediaHidden = !mediaHidden;
    updateSidebar();
  };
  const h = app.querySelector("#history")!;
  mountFullscreen(h);
  button(
    "Undo",
    () => {
      history!.undo();
      changed();
    },
    h,
  );
  button(
    "Redo",
    () => {
      history!.redo();
      changed();
    },
    h,
  );
  for (const [label, symbol] of [
    ["Undo", "↶"],
    ["Redo", "↷"],
  ]) {
    const control = Array.from(h.querySelectorAll("button")).find(
      (b) => b.textContent === label,
    )!;
    control.textContent = symbol;
    control.classList.add("history-arrow");
    control.setAttribute("aria-label", label);
    control.title = label;
  }
  const saveButton = button("Save", save, h);
  saveButton.innerHTML = icon("save");
  saveButton.setAttribute("aria-label", "Save");
  saveButton.title = "Save";
  if (pendingImports)
    button(
      "Cancel imports",
      () => {
        cancelImports = true;
        importRequest?.abort();
      },
      h,
    );
  button(
    "Help",
    () => {
      const d = document.createElement("dialog");
      d.className = "help-dialog";
      d.setAttribute("aria-label", "Editing basics");
      d.innerHTML = `
        <h2>Editing basics</h2>
        <p>Arrange clips in Import files first. The first timeline edit permanently locks rough arrangement, even after undo. Import stays available; add new clips from Cut and edit at the playhead.</p>
        <h3>Cut and frame</h3>
        <p>Hand moves clips in time or between tracks. Move positions content in the preview; drag a corner to resize. Trim with clip edges or the inspector. Crop and Edit speed are in the inspector and the right-click menu. Speed changes also change audio pitch.</p>
        <p>Delete leaves gaps. Click or right-click a bounded gap to close it on that track only. Ctrl/Command-click selects multiple clips. Scroll inside the timeline to reach the other tracks and music.</p>
        <h3>Color, fades and sound</h3>
        <p>Select a clip for exposure, contrast, saturation and cool/warm white balance. Sliders preview while dragging. Show original compares the clip; Reset color and Copy color/Paste color manage its settings.</p>
        <p>Gold handles adjust visual fades; purple handles adjust audio fades. Enter exact fade seconds in the inspector or Sound and music. That tab also controls clip volume/mute and one background music source. Fit music to video trims excess music without extending or stretching it.</p>
        <h3>Loading and playback</h3>
        <p>Smooth previews prepare automatically in short sections around the playhead. Automatic previews: on/paused controls background preparation. Prepare smooth previews creates complete previews and can be canceled. Original videos remain available while preparation is pending.</p>
        <p>Pause or Space during buffering cancels automatic resume. Clear media cache removes generated previews and analysis and pauses automatic preparation; turn it on again to regenerate previews.</p>
        <h3>Save and export</h3>
        <p>Edits autosave. Save requests an immediate save; newer recovery snapshots can be restored when reopening. If the main project file is missing or unreadable, a valid backup can be restored after confirmation. Keep the whole project folder, including media, when moving or backing up work. Export defaults to AV1/Opus WebM and offers other installed formats in File type. All project exports use original media. Only convert video filetype on the start screen converts a source without a project.</p>
        <h3>Shortcuts</h3>
        <p>Space: play/pause. Delete: remove selected clips. Ctrl/Command+Z: undo. Ctrl/Command+Shift+Z: redo. Ctrl/Command+S: save. Ctrl/Command+C: copy the selected clip(s). Ctrl/Command+V: paste at the playhead, shifting following clips on the affected track(s) back. Shift+F10 on a clip: context menu. Escape: cancel a drag or close an unapplied dialog. Editing shortcuts are suppressed while typing or while a dialog is open.</p>`;
      button(
        "Close help",
        () => {
          d.close();
          d.remove();
        },
        d,
      );
      d.oncancel = () => d.remove();
      document.body.append(d);
      d.showModal();
    },
    h,
  );
  button(
    "Clear media cache",
    async () => {
      await resetPreviewPreparation();
      releasePreview();
      await api("clear-cache", {});
      render();
    },
    h,
  );
  if (status.startsWith("Save failed"))
    button(
      "Download manifest",
      () => {
        const blob = new Blob([JSON.stringify(history!.project, null, 2)], {
          type: "application/json",
        });
        const url = URL.createObjectURL(blob),
          a = document.createElement("a");
        a.href = url;
        a.download = "project.simplevideo.json";
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      },
      h,
    );
  button(
    "Close project",
    async () => {
      await save();
      if (status === "Saved") {
        if (subtitleRequest?.id === history?.project.id)
          subtitleRequest?.abort.abort();
        history = null;
        start();
      }
    },
    h,
  );
  for (const t of [
    "Import files",
    "Cut and edit",
    "Sound and music",
    "Subtitles",
    "Export",
  ]) {
    const b = button(
      t,
      () => {
        tab = t;
        render();
      },
      app.querySelector("nav")!,
    );
    b.classList.toggle("active", tab === t);
    if (tab === t) b.setAttribute("aria-current", "page");
  }
  const navigation = app.querySelector("nav")!;
  const activeTab = navigation.querySelector<HTMLElement>(".active")!;
  const indicator = document.createElement("span");
  indicator.className = "tab-indicator";
  indicator.setAttribute("aria-hidden", "true");
  navigation.append(indicator);
  function positionIndicator(animate = false) {
    const bounds = activeTab.getBoundingClientRect();
    const navBounds = navigation.getBoundingClientRect();
    indicator.style.left = `${bounds.left - navBounds.left}px`;
    indicator.style.width = `${bounds.width}px`;
    indicator.style.height = `${bounds.height}px`;
    if (
      animate &&
      previousTab &&
      !matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      indicator.animate(
        [
          {
            transform: `translateX(${previousTab.left - bounds.left}px) scaleX(${previousTab.width / bounds.width})`,
          },
          { transform: "translateX(0) scaleX(1)" },
        ],
        { duration: 280, easing: "cubic-bezier(.22,1,.36,1)" },
      );
  }
  positionIndicator(true);
  const resizeTabs = new ResizeObserver(() => {
    if (!navigation.isConnected) {
      resizeTabs.disconnect();
      return;
    }
    positionIndicator();
  });
  resizeTabs.observe(navigation);
  app.querySelector<HTMLInputElement>("#files")!.onchange = (e) =>
    void importFiles((e.target as HTMLInputElement).files!);
  app.ondragover = (e) => e.preventDefault();
  app.ondrop = (e) => {
    e.preventDefault();
    if (e.dataTransfer?.files.length) void importFiles(e.dataTransfer.files);
  };
  for (const a of p.assets) {
    const item = document.createElement("article");
    item.className = "asset";
    item.draggable = a.kind !== "audio";
    item.ondragend = () => {
      dragged = null;
    };
    item.innerHTML = `<strong>${esc(a.name)}</strong><small>${a.kind} · ${a.kind === "image" ? `${a.width} × ${a.height}` : (a.duration / TICKS).toFixed(1) + " s"}</small><select aria-label="Track for ${esc(a.name)}">${p.tracks.map((_, i) => `<option value="${i}">Track ${i + 1}</option>`).join("")}</select>`;
    button(
      "Add to track",
      () => addAsset(a.id, Number(item.querySelector("select")!.value)),
      item,
    ).disabled =
      (tab === "Import files" && p.arrangementLocked) || a.kind === "audio";
    button(
      "Remove from project",
      () => {
        const used =
          p.tracks.flat().some((c) => c.assetId === a.id) ||
          p.music?.assetId === a.id;
        if (
          used &&
          !confirm(
            `Remove ${a.name} and all its timeline clips from this project? You can undo this.`,
          )
        )
          return;
        history!.commit(removeAsset(history!.project, a.id));
        session.selection = [];
        changed();
      },
      item,
    ).disabled = !!pendingImports;
    if (a.kind !== "audio") {
      const thumb = document.createElement("img");
      thumb.alt = a.name;
      thumb.dataset.asset = a.id;
      thumb.draggable = false;
      thumb.src = `/api/thumbnail?project=${p.id}&asset=${a.id}&token=${token}`;
      item.prepend(thumb);
      const preview = prepareDragPreview(a, thumb);
      item.ondragstart = (e) => {
        if ((e.target as HTMLElement).closest("button, select, input, label")) {
          e.preventDefault();
          return;
        }
        dragged = { asset: a.id };
        e.dataTransfer?.setData("application/simplevideo-asset", a.id);
        preview(e);
      };
    }
    if (missingIds.includes(a.id)) {
      const warning = document.createElement("p");
      warning.className = "missing";
      warning.textContent = "Source missing. Relink a replacement below.";
      item.append(warning);
    }
    const replaceLabel = document.createElement("label");
    replaceLabel.textContent = "Relink source";
    const replace = document.createElement("input");
    replace.type = "file";
    replace.setAttribute("aria-label", "Relink " + a.name);
    replace.title = "Replace a missing source with a local file";
    replace.onchange = async () => {
      const file = replace.files?.[0];
      if (!file) return;
      try {
        const replacement: Asset = await api(
          "import",
          file,
          "name=" + encodeURIComponent(file.name),
        );
        if (replacement.kind !== a.kind || replacement.duration < a.duration)
          throw Error(
            "Replacement must have the same type and at least the original duration",
          );
        history!.commit({
          ...history!.project,
          assets: history!.project.assets.map((old) =>
            old.id === a.id ? { ...replacement, id: a.id } : old,
          ),
        });
        missingIds = missingIds.filter((id) => id !== a.id);
        changed();
        await save();
      } catch (e) {
        fail(e);
      }
    };
    replaceLabel.append(replace);
    item.append(replaceLabel);
    app.querySelector("#assets")!.append(item);
  }
  const work = app.querySelector("#work")!;
  if (tab === "Import files") {
    work.innerHTML = `<div class="eyebrow">BUILD YOUR ROUGH SEQUENCE</div><h1>Arrange clips</h1><p>${p.arrangementLocked ? "Arrangement locked because timeline editing has started. Add and move clips in Cut and edit." : "Cards have equal width. Actual durations are shown on each clip."}</p><div id="tracks"></div>`;
    p.tracks.forEach((track, t) => {
      const row = document.createElement("div");
      row.className = "track";
      row.innerHTML = `<h3>Track ${t + 1}<small>${t === 3 ? "Top visual layer" : t === 0 ? "Bottom visual layer" : ""}</small></h3><div class="cards"></div>`;
      const cards = row.querySelector(".cards")!;
      row.ondragover = (e) => {
        if (!dragged || p.arrangementLocked) return;
        e.preventDefault();
        app
          .querySelectorAll(".drag-target")
          .forEach((el) => el.classList.remove("drag-target"));
        ((e.target as HTMLElement).closest(".clip") || row).classList.add(
          "drag-target",
        );
      };
      row.ondragleave = (e) => {
        if (!row.contains(e.relatedTarget as Node | null))
          row
            .querySelectorAll(".drag-target")
            .forEach((el) => el.classList.remove("drag-target"));
        row.classList.remove("drag-target");
      };
      row.ondrop = (e) => {
        e.preventDefault();
        e.stopPropagation();
        try {
          if (dragged?.asset) addAsset(dragged.asset, t);
          else if (dragged?.clip) moveClip(dragged.clip, t, track.length);
        } catch (e) {
          fail(e);
        }
        dragged = null;
      };
      track.forEach((c, index) => {
        const a = p.assets.find((a) => a.id === c.assetId)!;
        const card = document.createElement("article");
        card.className = "clip" + (selected === c.id ? " selected" : "");
        card.draggable = !p.arrangementLocked;
        const thumbnail = app.querySelector<HTMLImageElement>(
          `#assets .asset img[data-asset="${a.id}"]`,
        );
        const preview = thumbnail
          ? prepareDragPreview(a, thumbnail, "move")
          : null;
        card.ondragstart = (e) => {
          dragged = { clip: c.id };
          e.dataTransfer?.setData("application/simplevideo-clip", c.id);
          preview?.(e);
        };
        card.ondragend = () => {
          dragged = null;
        };
        card.onclick = () => {
          selected = c.id;
        };
        card.ondrop = (e) => {
          e.preventDefault();
          e.stopPropagation();
          try {
            if (dragged?.asset) addAsset(dragged.asset, t, index);
            else if (dragged?.clip) moveClip(dragged.clip, t, index);
          } catch (e) {
            fail(e);
          }
          dragged = null;
        };
        card.innerHTML = `<strong>${esc(a.name)}</strong><small>${(duration(c) / TICKS).toFixed(1)} s · ${(c.start / TICKS).toFixed(1)} s start</small>`;
        button(
          "←",
          () => moveClip(c.id, t, Math.max(0, index - 1)),
          card,
        ).disabled = p.arrangementLocked;
        button(
          "→",
          () => moveClip(c.id, t, Math.min(track.length - 1, index + 1)),
          card,
        ).disabled = p.arrangementLocked;
        const select = document.createElement("select");
        select.setAttribute("aria-label", "Move clip to track");
        p.tracks.forEach((_, i) =>
          select.add(new Option("Track " + (i + 1), String(i), false, t === i)),
        );
        select.disabled = p.arrangementLocked;
        select.onchange = () => {
          try {
            moveClip(
              c.id,
              Number(select.value),
              p.tracks[Number(select.value)].length,
            );
          } catch (e) {
            fail(e);
          }
        };
        card.append(select);
        button(
          "Remove",
          () => {
            const n = structuredClone(p);
            n.tracks[t].splice(index, 1);
            let time = 0;
            for (const clip of n.tracks[t]) {
              clip.start = time;
              time += duration(clip);
            }
            history!.commit(n);
            changed();
          },
          card,
        ).disabled = p.arrangementLocked;
        cards.append(card);
      });
      if (!track.length)
        cards.innerHTML =
          '<p class="empty">Drop media here, or use Add to track</p>';
      app.querySelector("#tracks")!.append(row);
    });
  } else {
    const context = {
      project: () => history!.project,
      commit: (next: Project) => {
        if (next !== history!.project) {
          history!.commit(next);
          changed();
        } else render();
      },
      url: (id: string) =>
        `/api/media?project=${p.id}&asset=${id}&token=${token}`,
      error: fail,
    };
    if (tab === "Cut and edit") disposeTimeline = mountEditor(work, context);
    else if (tab === "Sound and music") mountSound(work, context);
    else if (tab === "Subtitles") {
      captionControls(work, p, !!pendingImports);
      if (p.tracks.some((track) => track.length) || p.music) {
        const preview = document.createElement("div");
        preview.className = "caption-preview";
        work.append(preview);
        mountPreview(preview, p, context.url);
      }
    } else mountExport(work, p, api, chooseFolder, context.url);
  }
}
type SlideshowOption = "beatSync" | "flash" | "shake";
let beatRequest:
  | { project: string; music: string; option: SlideshowOption }
  | undefined;
async function setSlideshowOption(option: SlideshowOption, enabled: boolean) {
  const opening = history?.project;
  const settings = opening?.slideshow;
  if (!opening || !settings) return;
  const analyzed =
    option === "beatSync" ? settings.beatGrid : settings.beatGrid?.impacts;
  if (!enabled || analyzed || !settings.musicId) {
    history!.commit(
      buildSlideshow({
        ...opening,
        slideshow: { ...settings, [option]: enabled },
      }),
    );
    changed();
    return;
  }
  const request = { project: opening.id, music: settings.musicId, option };
  beatRequest = request;
  render();
  let grid: BeatGrid | undefined;
  try {
    await save();
    if (
      history?.project.id !== request.project ||
      history.project.slideshow?.musicId !== request.music
    )
      return;
    const analysis: unknown = await api(
      "slideshow-beats",
      undefined,
      "asset=" + encodeURIComponent(request.music),
    );
    if (isBeatGrid(analysis)) grid = analysis;
  } catch {
    // The workstation remains usable with fixed timings if analysis fails.
  } finally {
    if (beatRequest === request) {
      beatRequest = undefined;
      const latest = history?.project;
      const slideshow = latest?.slideshow;
      if (
        latest?.id === request.project &&
        slideshow?.musicId === request.music
      ) {
        history!.commit(
          buildSlideshow({
            ...latest,
            slideshow: {
              ...slideshow,
              [option]: true,
              beatGrid: grid ?? slideshow.beatGrid,
            },
          }),
        );
        changed();
      } else render();
    }
  }
}

function renderSlideshow() {
  const previousGrid = app.querySelector<HTMLElement>(".slideshow-grid");
  const p = history!.project;
  const analyzing =
    beatRequest?.project === p.id && beatRequest.music === p.slideshow?.musicId;
  app.classList.remove("editor-mode", "sound-mode");
  app.innerHTML = `<header class="editor-header slideshow-header"><span class="brand">${brand}</span><div class="project-identity"><span>Project name:</span><strong title="${esc(p.name)}">${esc(p.name)}</strong></div><div class="project-save-status"><span class="status-caption">Project</span><span role="status">${esc(status)}</span></div><nav aria-label="Image-to-video workstations"></nav><div id="history"></div></header><div class="notice" role="alert"></div><main class="slideshow-workspace"></main><footer class="editor-footer">${p.width} × ${p.height} · 30 fps <span>${esc(folder)}</span></footer>`;
  mountNotice();
  const controls = app.querySelector("#history")!;
  mountFullscreen(controls);
  button(
    "Undo",
    () => {
      history!.undo();
      changed();
    },
    controls,
  ).disabled = !!pendingImports || analyzing;
  button(
    "Redo",
    () => {
      history!.redo();
      changed();
    },
    controls,
  ).disabled = !!pendingImports || analyzing;
  for (const [label, symbol] of [
    ["Undo", "↶"],
    ["Redo", "↷"],
  ]) {
    const control = Array.from(controls.querySelectorAll("button")).find(
      (b) => b.textContent === label,
    )!;
    control.textContent = symbol;
    control.classList.add("history-arrow");
    control.setAttribute("aria-label", label);
    control.title = label;
  }
  const saveButton = button("Save", save, controls);
  saveButton.innerHTML = icon("save");
  saveButton.classList.add("history-save");
  saveButton.setAttribute("aria-label", "Save");
  saveButton.title = "Save";
  if (pendingImports)
    button(
      "Cancel imports",
      () => {
        cancelImports = true;
        importRequest?.abort();
      },
      controls,
    );
  button(
    "Open in normal editor",
    async () => {
      session.playing = false;
      session.playhead = 0;
      const next = structuredClone(history!.project);
      delete next.slideshow;
      history!.commit(next);
      tab = "Cut and edit";
      changed();
      await save();
    },
    controls,
  ).disabled = !!pendingImports || analyzing;
  button(
    "Close project",
    async () => {
      await save();
      if (status === "Saved") {
        if (subtitleRequest?.id === history?.project.id)
          subtitleRequest?.abort.abort();
        history = null;
        start();
      }
    },
    controls,
  ).disabled = !!pendingImports || analyzing;
  app.ondragover = (e) => e.preventDefault();
  app.ondrop = (e) => {
    e.preventDefault();
    if (!analyzing && e.dataTransfer?.files.length)
      void importFiles(e.dataTransfer.files);
  };
  mountSlideshow(app.querySelector("main")!, {
    importing: !!pendingImports,
    previousGrid,
    navigation: app.querySelector("nav")!,
    refresh: render,
    project: p,
    commit: (next) => {
      if (
        history?.project.id !== p.id ||
        history.project.revision !== p.revision
      )
        return;
      const focused = document.activeElement?.getAttribute("aria-label");
      session.playing = false;
      history!.commit(next);
      changed();
      if (focused)
        Array.from(app.querySelectorAll<HTMLElement>("[aria-label]"))
          .find((el) => el.getAttribute("aria-label") === focused)
          ?.focus({ preventScroll: true });
    },
    importFiles: (files) => importFiles(files),
    busy: !!pendingImports || analyzing,
    analyzing: analyzing ? beatRequest!.option : undefined,
    setSlideshowOption,
    api,
    chooseFolder,
    url: (id) => `/api/media?project=${p.id}&asset=${id}&token=${token}`,
    mountCaptions: (parent) =>
      captionControls(parent, p, !!pendingImports || analyzing),
  });
}
window.addEventListener("keydown", (e) => {
  if (!history) return;
  const typing = (e.target as HTMLElement).matches(
    "input,textarea,select,[contenteditable=true]",
  );
  if (document.querySelector("dialog[open]")) return;
  if (!typing && e.code === "Space") {
    e.preventDefault();
    document.querySelector<HTMLButtonElement>("[data-playback]")?.click();
  }
  if (
    !history.project.slideshow &&
    tab === "Cut and edit" &&
    !typing &&
    (e.ctrlKey || e.metaKey) &&
    !e.altKey &&
    !e.shiftKey &&
    ["c", "v"].includes(e.key.toLowerCase())
  ) {
    if (e.key.toLowerCase() === "c") {
      const copied = history.project.tracks.flatMap((track, trackIndex) =>
        track
          .filter((clip) => session.selection.includes(clip.id))
          .map((clip) => ({ clip, track: trackIndex })),
      );
      // Keep native copy for selected page text and when no clip is selected.
      if (copied.length && !window.getSelection()?.toString()) {
        e.preventDefault();
        const earliest = Math.min(...copied.map(({ clip }) => clip.start));
        session.clipboard = {
          projectId: history.project.id,
          clips: copied.map(({ clip, track }) => ({
            clip: structuredClone(clip),
            track,
            offset: clip.start - earliest,
          })),
        };
      }
    } else if (session.clipboard) {
      e.preventDefault();
      try {
        if (session.clipboard.projectId !== history.project.id)
          throw Error("The copied clip belongs to another project");
        const inserted = insertClipCopies(
          history.project,
          session.clipboard.clips,
          session.playhead,
        );
        history.commit(inserted.project);
        session.selection = inserted.ids;
        session.gap = null;
        changed();
      } catch (error) {
        fail(error);
      }
    }
  }
  if (
    !history.project.slideshow &&
    !typing &&
    e.key === "Delete" &&
    session.selection.length
  ) {
    e.preventDefault();
    try {
      history.commit(removeClips(history.project, session.selection));
      session.selection = [];
      changed();
    } catch (error) {
      fail(error);
    }
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
    e.preventDefault();
    void save();
  }
  if (!typing && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
    e.preventDefault();
    if (
      pendingImports ||
      (beatRequest?.project === history.project.id &&
        beatRequest.music === history.project.slideshow?.musicId)
    )
      return;
    e.shiftKey ? history.redo() : history.undo();
    changed();
  }
});
start();

window.addEventListener("pagehide", () => {
  releasePreview();
  void stopPreviewPreparation();
});
