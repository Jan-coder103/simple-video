import { randomUUID } from "node:crypto";
import { promises as fs, constants } from "node:fs";
import path from "node:path";
import { validate, type Project } from "../src/core.js";
export const manifest = "project.simplevideo.json";
type Pending = {
  project: Project;
  waiters: { resolve: () => void; reject: (e: unknown) => void }[];
};
export class Store {
  private pending = new Map<boolean | "backup", Pending>();
  private restoring: Promise<Project> | null = null;
  private writing = false;
  constructor(public folder: string) {}
  async read(recovery = false) {
    return validate(
      JSON.parse(
        await fs.readFile(
          path.join(this.folder, recovery ? "recovery.json" : manifest),
          "utf8",
        ),
      ),
    );
  }
  async readBackup() {
    const file = await fs.realpath(path.join(this.folder, manifest + ".bak"));
    const root = await fs.realpath(this.folder);
    if (!file.startsWith(root + path.sep))
      throw Error("Backup outside project folder");
    return validate(JSON.parse(await fs.readFile(file, "utf8")));
  }
  restoreBackup(id: string, revision: number): Promise<Project> {
    if (this.restoring) return this.restoring;
    this.restoring = this.readBackup()
      .then((candidate) => {
        if (candidate.id !== id || candidate.revision !== revision)
          throw Error("The backup changed. Open the project again.");
        return new Promise<void>((resolve, reject) => {
          this.pending.set("backup", {
            project: candidate,
            waiters: [{ resolve, reject }],
          });
          void this.drain();
        });
      })
      .then(() => this.read())
      .finally(() => {
        this.restoring = null;
      });
    return this.restoring;
  }
  private async restore(candidate: Project) {
    // Another writer may have repaired the project while confirmation was open.
    try {
      const current = await this.read();
      if (current.id !== candidate.id)
        throw Error("Project identity changed. Open the project again.");
      return;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code && code !== "ENOENT") throw e;
      if ((e as Error).message.startsWith("Project identity changed")) throw e;
    }
    const latest = await this.readBackup();
    if (JSON.stringify(latest) !== JSON.stringify(candidate))
      throw Error("The backup changed. Open the project again.");
    const target = path.join(this.folder, manifest);
    try {
      await fs.copyFile(
        target,
        path.join(this.folder, `${manifest}.corrupt-${randomUUID()}.json`),
        constants.COPYFILE_EXCL,
      );
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
    // Preserve both the unreadable file and the validated backup; replace only the primary.
    await this.write(candidate, false, true);
  }
  save(p: Project, recovery = false): Promise<void> {
    validate(p);
    const snapshot = structuredClone(p);
    return new Promise((resolve, reject) => {
      const prior = this.pending.get(recovery);
      if (prior && prior.project.revision > p.revision) {
        reject(Error("A newer revision is pending"));
        return;
      }
      this.pending.set(recovery, {
        project: snapshot,
        waiters: [...(prior?.waiters || []), { resolve, reject }],
      });
      void this.drain();
    });
  }
  private async drain() {
    if (this.writing) return;
    this.writing = true;
    try {
      while (this.pending.size) {
        const [recovery, entry] = this.pending.entries().next().value!;
        this.pending.delete(recovery);
        try {
          if (recovery === "backup") await this.restore(entry.project);
          else await this.write(entry.project, recovery);
          entry.waiters.forEach((w) => w.resolve());
        } catch (e) {
          entry.waiters.forEach((w) => w.reject(e));
        }
      }
    } finally {
      this.writing = false;
    }
  }
  private async write(p: Project, recovery: boolean, restoring = false) {
    const target = path.join(
      this.folder,
      recovery ? "recovery.json" : manifest,
    );
    if (!restoring)
      try {
        const disk = JSON.parse(await fs.readFile(target, "utf8"));
        if (disk.revision > p.revision)
          throw Error("A newer revision is already saved");
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      }
    const temp = target + ".tmp";
    const handle = await fs.open(
      temp,
      constants.O_WRONLY |
        constants.O_CREAT |
        constants.O_TRUNC |
        constants.O_NOFOLLOW,
    );
    try {
      await handle.writeFile(JSON.stringify(p, null, 2));
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (!recovery && !restoring)
      await (async () => {
        const backup = target + ".bak.tmp";
        await fs.rm(backup, { force: true });
        try {
          await fs.copyFile(target, backup, constants.COPYFILE_EXCL);
          await fs.rename(backup, target + ".bak");
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
        }
      })();
    await fs.rename(temp, target);
  }
}
