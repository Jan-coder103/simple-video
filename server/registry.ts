import { promises as fs } from "node:fs";
import path from "node:path";
import { Store } from "./storage";
export class Registry {
  private folders: string[] = [];
  private writer = Promise.resolve();
  constructor(private file: string) {}
  async load() {
    try {
      const list = JSON.parse(await fs.readFile(this.file, "utf8"));
      if (Array.isArray(list))
        this.folders = list.filter((v) => typeof v === "string").slice(0, 100);
    } catch {}
  }
  async add(folder: string) {
    this.folders = [folder, ...this.folders.filter((f) => f !== folder)].slice(
      0,
      100,
    );
    const text = JSON.stringify(this.folders);
    this.writer = this.writer
      .catch(() => {})
      .then(async () => {
        await fs.mkdir(path.dirname(this.file), { recursive: true });
        await fs.writeFile(this.file + ".tmp", text);
        await fs.rename(this.file + ".tmp", this.file);
      });
    await this.writer;
  }
  async recent() {
    const results: { folder: string; name: string; id: string }[] = [];
    for (const folder of this.folders) {
      try {
        const store = new Store(folder);
        const project = await store.read().catch(() => store.readBackup());
        results.push({ folder, name: project.name, id: project.id });
        if (results.length === 3) break;
      } catch {
        /* Moved or deleted projects should not occupy recent slots. */
      }
    }
    return results;
  }
  async recoveries() {
    const results = [];
    for (const folder of this.folders) {
      try {
        const store = new Store(folder),
          p = await store.read(),
          r = await store.read(true);
        if (r.id === p.id && r.revision > p.revision) {
          const stat = await fs.stat(path.join(folder, "recovery.json"));
          results.push({
            folder,
            name: r.name,
            revision: r.revision,
            time: stat.mtime.toISOString(),
          });
        }
      } catch {}
    }
    return results;
  }
}
