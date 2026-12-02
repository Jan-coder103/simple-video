import { type Asset, type Project } from "./core";
import { session, invalidatePreview } from "./session";
import {
  chunkStart,
  previewKey,
  previewPlan,
  type PreviewResult,
} from "./preview-plan";
let project: Project | null = null;
let urlFor: ((id: string) => string) | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let pending: Promise<void> | null = null;
let enabled = true,
  suspended = false,
  generation = 0;
const ready = new Map<string, { path: string; epoch: number }>();
const failed = new Set<string>();
const rejected = new Set<string>();
const full = new Map<string, { path: string; epoch: number }>();
let fullEpoch = 0;
let message = "";
const token = () =>
  document.querySelector<HTMLMetaElement>('meta[name="app-token"]')!.content;
async function send(p: Project, requests: ReturnType<typeof previewPlan>) {
  const r = await fetch(
    `/api/preview-plan?project=${encodeURIComponent(p.id)}`,
    {
      method: "POST",
      keepalive: requests.length === 0,
      headers: { "Content-Type": "application/json", "x-app-token": token() },
      body: JSON.stringify({ requests }),
    },
  );
  if (!r.ok) throw Error("Preview preparation unavailable");
  return (await r.json()) as { items: PreviewResult[] };
}
function schedule(delay = 1000) {
  clearTimeout(timer);
  if (
    project &&
    enabled &&
    !suspended &&
    project.assets.some((a) => a.kind === "video")
  )
    timer = setTimeout(() => {
      void poll();
    }, delay);
}
async function poll() {
  if (!project || !enabled || suspended || pending) return;
  const p = project,
    epoch = generation;
  const requests = previewPlan(p, session.playhead);
  const oldMessage = message;
  let changed = false;
  pending = (async () => {
    try {
      const { items } = await send(p, requests);
      if (epoch !== generation || project?.id !== p.id) return;
      for (const item of items) {
        const key = previewKey(item);
        if (item.status === "ready") {
          const a = p.assets.find((a) => a.id === item.assetId);
          if (ready.get(key)?.path !== a?.path || failed.has(key))
            changed = true;
          if (a) ready.set(key, { path: a.path, epoch });
          failed.delete(key);
        } else if (item.status === "failed") {
          if (!failed.has(key)) changed = true;
          failed.add(key);
        }
      }
      while (ready.size > 64) ready.delete(ready.keys().next().value!);
      message = items.some(
        (i) => i.status === "queued" || i.status === "running",
      )
        ? "Preparing smooth previews in the background…"
        : items.some((i) => i.status === "failed")
          ? "Some previews could not be prepared. Original videos remain available."
          : "Smooth previews ready";
    } catch {
      if (epoch === generation)
        message = "Using original videos. Preview preparation will retry.";
    }
  })();
  await pending;
  pending = null;
  if (changed || message !== oldMessage) invalidatePreview();
  schedule();
}
export function updatePreviewProject(
  p: Project,
  mediaUrl: (id: string) => string,
) {
  if (project?.id !== p.id) {
    void stopPreviewPreparation();
    ready.clear();
    failed.clear();
    rejected.clear();
    full.clear();
    generation++;
    message = "";
    suspended = false;
    enabled = true;
  }
  project = p;
  urlFor = mediaUrl;
  schedule(100);
}
export function preparedSource(
  a: Asset,
  seconds: number,
): { url: string; offset: number; end: number; epoch: number } | null {
  const complete = full.get(a.id);
  if (complete?.path === a.path && urlFor)
    return {
      url: urlFor(a.id) + "&proxy=1",
      offset: 0,
      end: a.duration / 30000,
      epoch: complete.epoch,
    };
  const start = chunkStart(seconds),
    key = previewKey({ assetId: a.id, start });
  const cached = ready.get(key);
  if (
    !cached ||
    cached.path !== a.path ||
    failed.has(key) ||
    rejected.has(`${key}/${a.path}`) ||
    !urlFor
  )
    return null;
  return {
    url: urlFor(a.id) + `&previewChunk=${start}`,
    offset: start,
    end: Math.min(a.duration / 30000, start + 30),
    epoch: cached.epoch,
  };
}
export function rejectPreparedSource(a: Asset, seconds: number) {
  const key = previewKey({ assetId: a.id, start: chunkStart(seconds) });
  ready.delete(key);
  failed.add(key);
  rejected.add(`${key}/${a.path}`);
  full.delete(a.id);
}
export function acceptFullPreview(a: Asset) {
  full.set(a.id, { path: a.path, epoch: ++fullEpoch });
  invalidatePreview();
}
export const previewPreparationStatus = () =>
  enabled ? message : "Automatic previews paused";
export const automaticPreviewsEnabled = () => enabled;
export async function setAutomaticPreviews(value: boolean) {
  enabled = value;
  invalidatePreview();
  if (!value) {
    clearTimeout(timer);
    if (project) {
      await pending;
      await send(project, []).catch(() => {});
    }
  } else schedule(0);
}
/** Manual preparation shares disk safely with the background queue. */
export async function suspendPreviewPreparation(value: boolean) {
  suspended = value;
  if (value) {
    clearTimeout(timer);
    await pending;
    if (project) await send(project, []).catch(() => {});
  } else schedule(0);
}
export async function resetPreviewPreparation() {
  await setAutomaticPreviews(false);
  ready.clear();
  failed.clear();
  rejected.clear();
  full.clear();
  invalidatePreview();
  generation++;
}
export async function stopPreviewPreparation() {
  const old = project;
  project = null;
  urlFor = null;
  generation++;
  clearTimeout(timer);
  if (old) {
    await pending;
    await send(old, []).catch(() => {});
  }
}
