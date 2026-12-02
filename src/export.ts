import { type Project, projectDuration, TICKS } from "./core";
import { mountPreview } from "./preview";
type Api = (endpoint: string, body?: unknown, query?: string) => Promise<any>;
let projectId = "";
let activeJob: string | null = null,
  outputName = "My video.webm",
  quality = "balanced",
  outputFormat = "av1-webm";
type Format = { id: string; label: string; ext: string };
export function mountExport(
  parent: Element,
  p: Project,
  api: Api,
  chooseFolder: () => Promise<string | null>,
  url: (id: string) => string,
  options: { ready?: boolean; startLabel?: string; showPreview?: boolean } = {},
) {
  if (projectId !== p.id) {
    activeJob = null;
    projectId = p.id;
    outputFormat = "av1-webm";
    outputName = "My video.webm";
  }
  parent.innerHTML =
    '<h1>Export</h1><div class="export-grid"><div class="export-preview"></div><div class="export-settings"><p>Export from original media at the project dimensions and 30 fps.</p><label>File type<select aria-label="Export file type"><option value="">Loading formats…</option></select></label><label>Quality<select id="export-quality"><option value="smaller">Smaller file</option><option value="balanced">Balanced</option><option value="higher">Higher quality</option></select></label><label>Filename<input id="output"></label><button id="export-start">Choose output folder and export</button><button id="export-cancel" hidden>Cancel export</button><progress id="export-progress" max="1" value="0"></progress><div id="export-status" role="status"></div></div></div>';
  if (options.showPreview !== false && projectDuration(p))
    mountPreview(parent.querySelector(".export-preview")!, p, url);
  if (options.startLabel)
    parent.querySelector("#export-start")!.textContent = options.startLabel;
  const settings = parent.querySelector(".export-settings")!;
  const dimensions = document.createElement("p");
  dimensions.textContent = `${p.width} × ${p.height} · 30 fps · ${(projectDuration(p) / TICKS).toFixed(2)} seconds`;
  settings.prepend(dimensions);
  const name = parent.querySelector<HTMLInputElement>("#output")!,
    q = parent.querySelector<HTMLSelectElement>("#export-quality")!,
    start = parent.querySelector<HTMLButtonElement>("#export-start")!,
    cancel = parent.querySelector<HTMLButtonElement>("#export-cancel")!,
    message = parent.querySelector("#export-status")!,
    progress = parent.querySelector<HTMLProgressElement>("#export-progress")!;
  const format = parent.querySelector<HTMLSelectElement>(
    '[aria-label="Export file type"]',
  )!;
  let formats: Format[] = [],
    loading = true,
    exporting = !!activeJob;
  const retry = document.createElement("button");
  retry.textContent = "Retry loading formats";
  retry.hidden = true;
  settings.append(retry);
  function controls() {
    start.disabled =
      options.ready === false ||
      exporting ||
      loading ||
      !formats.some((f) => f.id === format.value);
    format.disabled = exporting || loading || !formats.length;
  }
  function extension() {
    const target = formats.find((f) => f.id === format.value);
    if (target) {
      outputFormat = target.id;
      outputName =
        (name.value.replace(/\.[^.]+$/, "") || "My video") + "." + target.ext;
      name.value = outputName;
    }
  }
  format.onchange = () => {
    extension();
    controls();
  };
  async function loadFormats() {
    loading = true;
    retry.hidden = true;
    controls();
    try {
      const list = await api("export-formats");
      if (!parent.isConnected) return;
      if (!Array.isArray(list)) throw Error("Invalid export format response");
      formats = list;
      format.replaceChildren();
      if (!formats.length) {
        format.add(new Option("No export encoders available", ""));
        throw Error(
          "Install FFmpeg with AV1, H.264 or VP9 encoders, restart the server, and retry.",
        );
      }
      if (!formats.some((f) => f.id === outputFormat))
        format.add(new Option("Choose an available format", "", true, true));
      for (const f of formats)
        format.add(new Option(f.label, f.id, false, f.id === outputFormat));
      extension();
      if (message.textContent?.startsWith("Could not load export formats."))
        message.textContent = "";
    } catch (e) {
      formats = [];
      format.replaceChildren(new Option("Export formats unavailable", ""));
      message.textContent =
        "Could not load export formats. " + (e as Error).message;
      retry.hidden = false;
    } finally {
      loading = false;
      controls();
    }
  }
  retry.onclick = () => {
    void loadFormats();
  };
  name.value = outputName;
  q.value = quality;
  name.oninput = () => (outputName = name.value);
  q.onchange = () => (quality = q.value);
  async function poll() {
    if (!activeJob || !parent.isConnected) return;
    try {
      const job = await api("job", undefined, "job=" + activeJob);
      progress.value = job.progress;
      message.textContent =
        job.status === "completed"
          ? "Exported to " + job.path
          : job.status === "failed"
            ? "Export failed: " + job.error
            : job.status === "canceled"
              ? "Export canceled. Incomplete output removed."
              : `Encoding revision ${job.revision} · ${Math.round(job.progress * 100)}% · ${Math.round(job.elapsed)} s elapsed${job.remaining !== null ? " · about " + Math.round(job.remaining) + " s remaining" : ""}`;
      const running = job.status === "running";
      exporting = running;
      controls();
      cancel.hidden = !running;
      if (running) setTimeout(() => void poll(), 400);
      else activeJob = null;
    } catch (e) {
      message.textContent = (e as Error).message;
      exporting = false;
      controls();
    }
  }
  start.onclick = async () => {
    if (
      options.ready === false ||
      exporting ||
      loading ||
      !formats.some((f) => f.id === format.value)
    )
      return;
    exporting = true;
    controls();
    const selectedFormat = outputFormat;
    try {
      const folder = await chooseFolder();
      if (!folder) return;
      const body = {
        project: structuredClone(p),
        folder,
        name: name.value,
        quality: q.value,
        format: selectedFormat,
        overwrite: false,
      };
      let job;
      try {
        job = await api("export", body);
      } catch (e) {
        if ((e as Error).message !== "Output exists") throw e;
        if (
          !confirm(
            "Replace the existing output file? It will only be replaced after a successful export.",
          )
        )
          return;
        job = await api("export", { ...body, overwrite: true });
      }
      activeJob = job.id;
      void poll();
    } catch (e) {
      message.textContent = "Export failed: " + (e as Error).message;
    } finally {
      if (!activeJob) {
        exporting = false;
        controls();
      }
    }
  };
  cancel.onclick = async () => {
    try {
      if (activeJob) await api("cancel-export", { job: activeJob });
      void poll();
    } catch (e) {
      message.textContent = (e as Error).message;
    }
  };
  controls();
  void loadFormats();
  if (activeJob) void poll();
  else
    void api("active-export")
      .then((job) => {
        if (job && parent.isConnected) {
          activeJob = job.id;
          exporting = true;
          controls();
          void poll();
        }
      })
      .catch(() => {});
}
