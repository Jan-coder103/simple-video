import { targetById } from "./formats";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { exportProject } from "./media";
import { projectDuration, TICKS, type Project } from "../src/core";
export type Job = {
  id: string;
  projectId: string;
  revision: number;
  status: "running" | "completed" | "failed" | "canceled";
  progress: number;
  elapsed: number;
  remaining: number | null;
  path: string;
  error?: string;
};
export class Jobs {
  private jobs = new Map<string, { job: Job; controller: AbortController }>();
  start(
    p: Project,
    source: string,
    folder: string,
    name: string,
    quality: string,
    overwrite: boolean,
    format = "av1-webm",
  ) {
    if ([...this.jobs.values()].some((v) => v.job.status === "running"))
      throw Error("An export is already running");
    const output = targetById(format);
    if (path.extname(name).toLowerCase() !== "." + output.ext)
      throw Error("Choose a filename ending in ." + output.ext);
    const controller = new AbortController(),
      id = randomUUID(),
      target = path.join(folder, name),
      temp = path.join(folder, `.${id}.${output.ext}`),
      snapshot = structuredClone(p);
    const job: Job = {
      id,
      projectId: p.id,
      revision: p.revision,
      status: "running",
      progress: 0,
      elapsed: 0,
      remaining: null,
      path: target,
    };
    this.jobs.set(id, { job, controller });
    const started = Date.now(),
      total = projectDuration(p) / TICKS;
    void (async () => {
      try {
        await exportProject(snapshot, source, temp, {
          quality,
          format,
          signal: controller.signal,
          onProgress: (seconds) => {
            job.progress = Math.min(0.999, seconds / total);
            job.elapsed = (Date.now() - started) / 1000;
            job.remaining =
              job.progress > 0.02
                ? (job.elapsed * (1 - job.progress)) / job.progress
                : null;
          },
        });
        if (controller.signal.aborted) throw Error("Export canceled");
        if (overwrite) await fs.rename(temp, target);
        else await fs.link(temp, target);
        job.progress = 1;
        job.status = "completed";
      } catch (e) {
        job.status = controller.signal.aborted ? "canceled" : "failed";
        job.error = (e as Error).message;
      } finally {
        job.elapsed = (Date.now() - started) / 1000;
        await fs.rm(temp, { force: true }).catch(() => {});
      }
    })();
    return job;
  }
  get(id: string, projectId: string) {
    const entry = this.jobs.get(id);
    if (!entry || entry.job.projectId !== projectId)
      throw Error("Export job unavailable");
    return entry.job;
  }
  cancel(id: string, projectId: string) {
    const job = this.get(id, projectId);
    if (job.status === "running") this.jobs.get(id)!.controller.abort();
    return job;
  }
  busy() {
    return [...this.jobs.values()].some((v) => v.job.status === "running");
  }
  active(projectId: string) {
    return (
      [...this.jobs.values()].find(
        (v) => v.job.projectId === projectId && v.job.status === "running",
      )?.job || null
    );
  }
  shutdown() {
    for (const entry of this.jobs.values()) entry.controller.abort();
  }
}
