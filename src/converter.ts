import { brand } from "./brand";
import "./converter.css";
import type { VideoInput, ConversionJob } from "../server/conversion";
type Api = (endpoint: string, body?: unknown, query?: string) => Promise<any>;
type Format = { id: string; label: string; ext: string };
export function mountConverter(
  app: Element,
  back: () => void,
  api: Api,
  chooseFolder: () => Promise<string | null>,
  token: string,
) {
  app.innerHTML = `<div class="converter-page"><header class="converter-header"><span class="brand">${brand}</span><h1>Convert video</h1><button id="back">Back</button></header><main class="converter"><div class="convert-grid"><section class="source-drop" aria-label="Video drop area"><h2>Source video</h2><p>Drop a video here or choose a file to preview it.</p><label class="file-label">Choose video<input id="video-source" type="file" accept="video/*,.mkv,.avi,.wmv,.flv,.mts,.m2ts,.m4v,.mpeg,.mpg,.3gp,.ogv"></label><div id="video-preview"><div class="converter-empty"><svg viewBox="0 0 48 48" width="48" height="48" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="5" y="9" width="38" height="30" rx="4"/><path d="m20 17 12 7-12 7z"/></svg><span>Your video preview appears here</span><small>MP4, MOV, MKV, WebM, AVI and other common video files</small></div></div><p id="source-info"></p></section><section class="convert-settings"><h2>Conversion settings</h2><label>Output format<select id="video-format" aria-label="Output format" disabled><option value="">Loading video formats…</option></select></label><p id="format-error" role="alert" hidden></p><button id="retry-formats" hidden>Retry loading formats</button><p class="format-hint">AV1 is the video codec; WebM or MP4 is the file container.</p><label>Quality<select id="video-quality"><option value="smaller">Smaller file</option><option value="balanced" selected>Balanced</option><option value="higher">Higher quality</option></select></label><label>Output filename<input id="video-output" value="Converted video.webm"></label><p class="format-hint">Keep the source dimensions, frame rate and audio. Odd dimensions are padded to the next even pixel size.</p><label>Output folder<input id="video-folder" readonly placeholder="Choose where to save your video"></label><button id="choose-video-folder">Choose output folder</button><p id="output-path" class="format-hint"></p><button id="convert" disabled>Convert video</button><button id="cancel-conversion" hidden>Cancel conversion</button><progress id="conversion-progress" max="1" value="0"></progress><div id="conversion-message" role="status">Choose a video to begin.</div></section></div></main><footer class="converter-footer"><span>Local conversion</span><span>Original dimensions · Original frame rate · Original audio</span></footer></div>`;
  const input = app.querySelector<HTMLInputElement>("#video-source")!,
    format = app.querySelector<HTMLSelectElement>("#video-format")!,
    quality = app.querySelector<HTMLSelectElement>("#video-quality")!,
    name = app.querySelector<HTMLInputElement>("#video-output")!,
    start = app.querySelector<HTMLButtonElement>("#convert")!,
    folderField = app.querySelector<HTMLInputElement>("#video-folder")!,
    choose = app.querySelector<HTMLButtonElement>("#choose-video-folder")!,
    outputPath = app.querySelector("#output-path")!,
    formatError = app.querySelector<HTMLElement>("#format-error")!,
    retry = app.querySelector<HTMLButtonElement>("#retry-formats")!,
    cancel = app.querySelector<HTMLButtonElement>("#cancel-conversion")!,
    message = app.querySelector("#conversion-message")!,
    progress = app.querySelector<HTMLProgressElement>("#conversion-progress")!,
    preview = app.querySelector("#video-preview")!,
    info = app.querySelector("#source-info")!,
    backButton = app.querySelector<HTMLButtonElement>("#back")!;
  progress.hidden = true;
  let source: VideoInput | null = null,
    formats: Format[] = [],
    job: ConversionJob | null = null,
    xhr: XMLHttpRequest | null = null,
    uploading = false,
    disposed = false,
    loadingFormats = true,
    destination = "";
  function controls() {
    const busy = uploading || job?.status === "running";
    input.disabled = !!busy;
    format.disabled = !!busy || loadingFormats || !formats.length;
    choose.disabled = !!busy;
    retry.disabled = !!busy || loadingFormats;
    quality.disabled = !!busy;
    name.disabled = !!busy;
    start.disabled = !!busy || !source || !formats.length || !destination;
    cancel.hidden = !busy;
    cancel.textContent = uploading
      ? "Cancel file transfer"
      : "Cancel conversion";
    backButton.textContent = busy ? "Cancel and go back" : "Back";
  }
  function report(e: unknown) {
    const detail = (e as Error).message;
    message.textContent =
      detail === "Open a project first"
        ? "The running server is outdated. Stop it with Ctrl+C, run npm run dev again, then refresh this page. No project is needed for conversion."
        : detail;
    controls();
  }
  function extension() {
    const target = formats.find((f) => f.id === format.value);
    if (target)
      name.value =
        (name.value.replace(/\.[^.]+$/, "") || "Converted video") +
        "." +
        target.ext;
    showPath();
  }
  format.onchange = extension;
  function showPath() {
    outputPath.textContent = destination
      ? "Will save to: " + destination.replace(/[\\/]$/, "") + "/" + name.value
      : "Choose an output folder before converting.";
  }
  name.oninput = showPath;
  choose.onclick = async () => {
    choose.disabled = true;
    try {
      const chosen = await chooseFolder();
      if (chosen && !disposed) {
        destination = chosen;
        folderField.value = chosen;
        showPath();
      }
    } catch (e) {
      report(e);
    } finally {
      controls();
    }
  };
  async function loadFormats() {
    loadingFormats = true;
    formats = [];
    format.replaceChildren(new Option("Loading video formats…", ""));
    formatError.hidden = true;
    retry.hidden = true;
    controls();
    try {
      const list: Format[] = await api("conversion-formats");
      if (disposed) return;
      if (!Array.isArray(list)) throw Error("Invalid format response");
      formats = list;
      format.replaceChildren();
      if (list.length) {
        for (const f of list)
          format.add(new Option(f.label, f.id, false, f.id === "av1-webm"));
        extension();
      } else {
        format.add(new Option("No video encoders available", ""));
        formatError.textContent =
          "No supported video encoders were found. Install FFmpeg with AV1, H.264 or VP9 encoding, restart npm run dev, and retry.";
        formatError.hidden = false;
        retry.hidden = false;
      }
    } catch (e) {
      if (disposed) return;
      format.replaceChildren(
        new Option("Formats unavailable — restart server", ""),
      );
      formatError.textContent =
        (e as Error).message === "Open a project first"
          ? "The running server is an older version. Stop it with Ctrl+C, run npm run dev again, then refresh this page. This converter does not need a project."
          : "Could not load output formats: " +
            (e as Error).message +
            ". Retry, or restart npm run dev and refresh this page.";
      formatError.hidden = false;
      retry.hidden = false;
    } finally {
      loadingFormats = false;
      controls();
    }
  }
  retry.onclick = () => void loadFormats();
  showPath();
  void loadFormats();
  async function load(file: File) {
    if (uploading || job?.status === "running") {
      message.textContent =
        "Finish or cancel the current conversion before choosing another source.";
      return;
    }
    uploading = true;
    job = null;
    progress.hidden = false;
    progress.value = 0;
    preview.replaceChildren();
    info.textContent = "";
    controls();
    try {
      if (source) {
        await api("conversion-release", { input: source.id });
        source = null;
      }
      const uploaded: VideoInput = await new Promise((resolve, reject) => {
        const request = new XMLHttpRequest();
        xhr = request;
        request.open(
          "POST",
          "/api/conversion-upload?name=" + encodeURIComponent(file.name),
        );
        request.setRequestHeader("x-app-token", token);
        request.upload.onprogress = (e) => {
          if (disposed) return;
          progress.value = e.lengthComputable ? e.loaded / e.total : 0;
          message.textContent = e.lengthComputable
            ? `Copying locally · ${Math.round((e.loaded / e.total) * 100)}%`
            : "Copying video locally…";
        };
        request.onload = () => {
          try {
            const data = JSON.parse(request.responseText);
            if (request.status >= 400) reject(Error(data.error));
            else resolve(data);
          } catch (e) {
            reject(e);
          }
        };
        request.onerror = () =>
          reject(
            Error("Local transfer failed. Choose the file again to retry."),
          );
        request.onabort = () => reject(Error("File transfer canceled."));
        request.send(file);
      });
      if (disposed) {
        await api("conversion-release", { input: uploaded.id });
        return;
      }
      source = uploaded;
      const video = document.createElement("video");
      video.controls = true;
      video.preload = "metadata";
      const thumbnail = `/api/conversion-thumbnail?input=${uploaded.id}&token=${token}`;
      video.poster = thumbnail;
      video.src = `/api/conversion-preview?input=${uploaded.id}&token=${token}`;
      video.onerror = () => {
        if (disposed) return;
        const image = document.createElement("img");
        image.alt = "First frame of " + uploaded.name;
        image.src = thumbnail;
        const note = document.createElement("p");
        note.className = "format-hint";
        note.textContent =
          "First-frame preview. Your browser cannot play this source format, but local conversion still works.";
        preview.replaceChildren(image, note);
      };
      preview.append(video);
      info.textContent = `${uploaded.name} · ${uploaded.width} × ${uploaded.height} · ${uploaded.duration.toFixed(1)} s · ${uploaded.codec.toUpperCase()}${uploaded.audio ? " · with audio" : " · no audio"}`;
      name.value = file.name.replace(/\.[^.]+$/, "") + "-converted";
      extension();
      progress.value = 0;
      progress.hidden = true;
      message.textContent =
        "Ready to convert. Source dimensions and frame rate are preserved.";
    } catch (e) {
      report(e);
    } finally {
      if (!source) progress.hidden = true;
      uploading = false;
      xhr = null;
      controls();
    }
  }
  input.onchange = () => {
    const file = input.files?.[0];
    if (file) void load(file);
  };
  const drop = app.querySelector<HTMLElement>(".source-drop")!;
  drop.ondragover = (e) => {
    e.preventDefault();
    drop.classList.add("drag-over");
  };
  drop.ondragleave = () => drop.classList.remove("drag-over");
  drop.ondrop = (e) => {
    e.preventDefault();
    drop.classList.remove("drag-over");
    const file = e.dataTransfer?.files[0];
    if (file) void load(file);
  };
  async function refresh() {
    if (!job || disposed) return;
    try {
      job = (await api(
        "conversion-job",
        undefined,
        "job=" + job.id,
      )) as ConversionJob;
      progress.value = job.progress;
      message.textContent =
        job.status === "completed"
          ? "Converted to " + job.path
          : job.status === "canceled"
            ? "Conversion canceled. Incomplete output removed."
            : job.status === "failed"
              ? "Conversion failed: " + job.error
              : `Converting locally · ${Math.round(job.progress * 100)}% · ${Math.round(job.elapsed)} s elapsed${job.remaining !== null ? " · about " + Math.round(job.remaining) + " s remaining" : ""}`;
      controls();
      if (job.status === "running") setTimeout(() => void refresh(), 400);
    } catch (e) {
      report(e);
    }
  }
  start.onclick = async () => {
    if (!source || !destination || !formats.length) return;
    start.disabled = true;
    try {
      const folder = destination;
      const body = {
        input: source.id,
        format: format.value,
        folder,
        name: name.value,
        quality: quality.value,
        overwrite: false,
      };
      try {
        job = await api("conversion-start", body);
      } catch (e) {
        if ((e as Error).message !== "Output exists") throw e;
        if (
          !confirm(
            "Replace the existing output file after conversion succeeds?",
          )
        )
          return;
        job = await api("conversion-start", { ...body, overwrite: true });
      }
      progress.hidden = false;
      void refresh();
    } catch (e) {
      report(e);
    } finally {
      controls();
    }
  };
  cancel.onclick = async () => {
    try {
      if (uploading) xhr?.abort();
      else if (job?.status === "running") {
        await api("conversion-cancel", { job: job.id });
        void refresh();
      }
    } catch (e) {
      report(e);
    }
  };
  backButton.onclick = async () => {
    backButton.disabled = true;
    try {
      xhr?.abort();
      if (job?.status === "running") {
        await api("conversion-cancel", { job: job.id });
        while (job.status === "running") {
          await new Promise((r) => setTimeout(r, 100));
          job = (await api(
            "conversion-job",
            undefined,
            "job=" + job.id,
          )) as ConversionJob;
        }
      }
      disposed = true;
      const video = preview.querySelector("video");
      if (video) {
        video.pause();
        video.removeAttribute("src");
        video.load();
      }
      if (source) await api("conversion-release", { input: source.id });
      back();
    } catch (e) {
      ((disposed = false), (loadingFormats = true), (destination = ""));
      report(e);
      backButton.disabled = false;
    }
  };
}
