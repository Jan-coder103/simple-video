import { proxyChunk } from "./derived";
import {
  previewKey,
  type PreviewRequest,
  type PreviewResult,
} from "../src/preview-plan";
export type PreviewWork = PreviewRequest & { file: string; cache: string };
type Plan = {
  work: PreviewWork[];
  touched: number;
  results: Map<string, PreviewResult>;
};
/** One encoder globally, with replaceable plans so obsolete seeks do not build a backlog. */
export class Previews {
  private plans = new Map<string, Plan>();
  private active?: {
    project: string;
    key: string;
    controller: AbortController;
    done: Promise<void>;
  };
  private timer: ReturnType<typeof setInterval>;
  private closed = false;
  constructor(
    private busy: () => boolean,
    private encode = proxyChunk,
  ) {
    this.timer = setInterval(() => this.pump(), 250);
    this.timer.unref();
  }
  plan(project: string, work: PreviewWork[]) {
    const previous = this.plans.get(project);
    const plan: Plan = {
      work: work.slice(0, 12),
      touched: Date.now(),
      results: previous?.results ?? new Map(),
    };
    const wanted = new Set(plan.work.map(previewKey));
    for (const key of plan.results.keys()) {
      const before = previous?.work.find((w) => previewKey(w) === key);
      const after = plan.work.find((w) => previewKey(w) === key);
      if (
        !wanted.has(key) ||
        before?.file !== after?.file ||
        before?.cache !== after?.cache
      ) {
        plan.results.delete(key);
        if (this.active?.project === project && this.active.key === key)
          this.active.controller.abort();
      }
    }
    this.plans.set(project, plan);
    const firstPending = plan.work.find(
      (w) =>
        !["ready", "failed"].includes(
          plan.results.get(previewKey(w))?.status ?? "queued",
        ),
    );
    if (
      this.active?.project === project &&
      (!wanted.has(this.active.key) ||
        (firstPending && previewKey(firstPending) !== this.active.key))
    )
      this.active.controller.abort();
    const result = plan.work.map(
      (w) =>
        plan.results.get(previewKey(w)) ?? {
          assetId: w.assetId,
          start: w.start,
          status: "queued" as const,
        },
    );
    this.pump();
    return result;
  }
  private pump() {
    if (this.closed) return;
    for (const [id, plan] of this.plans)
      if (Date.now() - plan.touched > 15000) {
        this.plans.delete(id);
        if (this.active?.project === id) this.active.controller.abort();
      }
    if (this.busy()) {
      this.active?.controller.abort();
      return;
    }
    if (this.active) return;
    for (const [project, plan] of this.plans) {
      const work = plan.work.find((w) => !plan.results.has(previewKey(w)));
      if (!work) continue;
      const key = previewKey(work),
        controller = new AbortController();
      plan.results.set(key, {
        assetId: work.assetId,
        start: work.start,
        status: "running",
      });
      const active = { project, key, controller, done: Promise.resolve() };
      this.active = active;
      active.done = (async () => {
        try {
          await this.encode(
            work.file,
            work.cache,
            work.start,
            controller.signal,
          );
          if (!controller.signal.aborted)
            plan.results.set(key, {
              assetId: work.assetId,
              start: work.start,
              status: "ready",
            });
        } catch (e) {
          if (!controller.signal.aborted)
            plan.results.set(key, {
              assetId: work.assetId,
              start: work.start,
              status: "failed",
              error: (e as Error).message,
            });
        } finally {
          if (controller.signal.aborted) plan.results.delete(key);
          if (this.active === active) this.active = undefined;
          this.pump();
        }
      })();
      return;
    }
  }
  async cancel(project: string) {
    this.plans.delete(project);
    if (this.active?.project === project) {
      const active = this.active;
      active.controller.abort();
      await active.done;
    }
  }
  async shutdown() {
    this.closed = true;
    clearInterval(this.timer);
    this.plans.clear();
    this.active?.controller.abort();
    await this.active?.done;
  }
}
