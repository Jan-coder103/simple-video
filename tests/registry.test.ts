import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import { Registry } from "../server/registry";
import { Store } from "../server/storage";
import { createProject } from "../src/core";

test("recent projects persist, deduplicate, skip missing folders, and retain backup recovery", async () => {
  const root = await fs.mkdtemp("/tmp/video-recents-");
  try {
    const registry = new Registry(`${root}/registry.json`);
    const folders = Array.from({ length: 4 }, (_, i) => `${root}/project${i}`);
    for (const [i, folder] of folders.entries()) {
      await fs.mkdir(folder);
      await new Store(folder).save(createProject(`Project ${i}`, 1920, 1080));
      await registry.add(folder);
    }
    await registry.add(`${root}/missing`);
    assert.deepEqual(
      (await registry.recent()).map((p) => p.name),
      ["Project 3", "Project 2", "Project 1"],
    );
    await registry.add(folders[1]);
    const reloaded = new Registry(`${root}/registry.json`);
    await reloaded.load();
    assert.deepEqual(
      (await reloaded.recent()).map((p) => p.name),
      ["Project 1", "Project 3", "Project 2"],
    );
    await fs.copyFile(
      `${folders[1]}/project.simplevideo.json`,
      `${folders[1]}/project.simplevideo.json.bak`,
    );
    await fs.unlink(`${folders[1]}/project.simplevideo.json`);
    assert.equal((await reloaded.recent())[0].name, "Project 1");
    await fs.rm(folders[1], { recursive: true });
    assert.deepEqual(
      (await reloaded.recent()).map((p) => p.name),
      ["Project 3", "Project 2", "Project 0"],
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
