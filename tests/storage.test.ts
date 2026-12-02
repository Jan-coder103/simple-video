import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Store, manifest } from "../server/storage.js";
import { createProject } from "../src/core.js";
test("ordered saves, reopen, recovery, stale rejection and last-good backup", async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "video-store-"));
  try {
    const s = new Store(folder),
      p = createProject("Test", 1920, 1080);
    await s.save(p);
    await Promise.all([
      s.save({ ...p, revision: 1 }),
      s.save({ ...p, revision: 2 }),
    ]);
    assert.equal((await new Store(folder).read()).revision, 2);
    assert.equal(
      JSON.parse(
        await fs.readFile(path.join(folder, manifest + ".bak"), "utf8"),
      ).revision,
      1,
    );
    await s.save({ ...p, revision: 3 }, true);
    assert.equal((await s.read(true)).revision, 3);
    assert.equal((await s.read()).revision, 2);
    await assert.rejects(s.save({ ...p, revision: 1 }), /newer/);
    await s.save({ ...p, revision: 4 });
    assert.equal((await s.read()).revision, 4);
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
});
test("failed writes preserve readable manifest and queue can retry", async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "video-fail-"));
  try {
    const s = new Store(folder),
      p = createProject("Test", 1280, 720);
    await s.save(p);
    await fs.mkdir(path.join(folder, manifest + ".tmp"));
    await assert.rejects(s.save({ ...p, revision: 1 }));
    assert.equal((await s.read()).revision, 0);
    await fs.rmdir(path.join(folder, manifest + ".tmp"));
    await s.save({ ...p, revision: 2 });
    assert.equal((await s.read()).revision, 2);
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
});
test("burst saves coalesce and temporary symlinks cannot overwrite outside files", async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "video-burst-"));
  try {
    const store = new Store(folder),
      p = createProject("Burst", 1280, 720);
    await store.save(p);
    await Promise.all(
      Array.from({ length: 40 }, (_, i) =>
        store.save({ ...p, revision: i + 1 }),
      ),
    );
    assert.equal((await store.read()).revision, 40);
    const outside = path.join(folder, "do-not-write.txt");
    await fs.writeFile(outside, "original");
    await fs.symlink(outside, path.join(folder, manifest + ".tmp"));
    await assert.rejects(store.save({ ...p, revision: 41 }));
    assert.equal(await fs.readFile(outside, "utf8"), "original");
    assert.equal((await store.read()).revision, 40);
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
});

test("backup recovery requires the expected backup and preserves corrupt primary bytes and media", async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "video-backup-"));
  try {
    const store = new Store(folder),
      p = createProject("Backup", 1280, 720);
    await store.save(p);
    await store.save({ ...p, revision: 1 });
    await fs.mkdir(path.join(folder, "media"));
    await fs.writeFile(path.join(folder, "media/original.bin"), "source bytes");
    await fs.writeFile(path.join(folder, manifest), "{incomplete");
    await assert.rejects(store.restoreBackup(p.id, 99), /backup changed/);
    assert.equal(
      await fs.readFile(path.join(folder, manifest), "utf8"),
      "{incomplete",
    );
    const results = await Promise.all([
      store.restoreBackup(p.id, 0),
      store.restoreBackup(p.id, 0),
    ]);
    assert.equal(results[0].revision, 0);
    assert.equal(results[1].revision, 0);
    const archived = (await fs.readdir(folder)).filter((f) =>
      f.includes(".corrupt-"),
    );
    assert.equal(archived.length, 1);
    assert.equal(
      await fs.readFile(path.join(folder, archived[0]), "utf8"),
      "{incomplete",
    );
    assert.equal((await store.readBackup()).revision, 0);
    assert.equal(
      await fs.readFile(path.join(folder, "media/original.bin"), "utf8"),
      "source bytes",
    );
    await store.save({ ...p, revision: 2 });
    assert.equal((await store.read()).revision, 2);
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
});
test("failed backup restoration leaves both primary and backup intact, and can retry", async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "video-backup-fail-"));
  try {
    const store = new Store(folder),
      p = createProject("Backup", 64, 64);
    await store.save(p);
    await store.save({ ...p, revision: 1 });
    const backup = await fs.readFile(path.join(folder, manifest + ".bak"));
    await fs.writeFile(path.join(folder, manifest), "damaged");
    await fs.mkdir(path.join(folder, manifest + ".tmp"));
    await assert.rejects(store.restoreBackup(p.id, 0));
    assert.equal(
      await fs.readFile(path.join(folder, manifest), "utf8"),
      "damaged",
    );
    assert.deepEqual(
      await fs.readFile(path.join(folder, manifest + ".bak")),
      backup,
    );
    await fs.rmdir(path.join(folder, manifest + ".tmp"));
    await store.restoreBackup(p.id, 0);
    assert.equal((await store.read()).revision, 0);
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
});
test("backup recovery handles a missing primary, rejects invalid backups, and does not roll back a repaired project", async () => {
  const folder = await fs.mkdtemp(
    path.join(os.tmpdir(), "video-backup-missing-"),
  );
  try {
    const store = new Store(folder),
      p = createProject("Backup", 64, 64);
    await store.save(p);
    await store.save({ ...p, revision: 1 });
    await fs.rm(path.join(folder, manifest));
    await store.restoreBackup(p.id, 0);
    assert.equal((await store.read()).revision, 0);
    await store.save({ ...p, revision: 5 });
    assert.equal((await store.restoreBackup(p.id, 0)).revision, 5);
    await fs.writeFile(path.join(folder, manifest + ".bak"), "invalid");
    await assert.rejects(store.restoreBackup(p.id, 0));
    assert.equal((await store.read()).revision, 5);
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
});
