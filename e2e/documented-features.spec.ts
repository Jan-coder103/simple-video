import { test, expect, type Page } from "@playwright/test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createProject, newClip, TICKS } from "../src/core";
import { Store, manifest } from "../server/storage";
async function folder(page: Page, value: string) {
  await page.locator("#folder-path").fill(value);
  await page.getByRole("button", { name: "Go to path", exact: true }).click();
  await expect(page.locator("#folder-path")).toHaveValue(value);
  await page
    .getByRole("button", { name: "Choose this folder", exact: true })
    .click();
}
async function open(page: Page, value: string) {
  await page.getByRole("button", { name: "Open project", exact: true }).click();
  await page
    .getByRole("button", { name: "Choose folder", exact: true })
    .click();
  await folder(page, value);
}
test("corrupt project offers explicit backup recovery, preserves files and then offers newer recovery edits", async ({
  page,
}) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "video-backup-ui-"));
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    await fs.mkdir(path.join(root, "media"));
    const p = createProject("Backup project", 640, 360),
      store = new Store(root);
    await store.save(p);
    await store.save({ ...p, revision: 1 });
    await store.save({ ...p, revision: 2, name: "Recovered edits" }, true);
    await fs.writeFile(path.join(root, manifest), "{broken project");
    await page.goto("/");
    await open(page, root);
    const dialog = page.getByRole("dialog", {
      name: "Recover project from backup",
      exact: true,
    });
    await expect(dialog).toBeVisible();
    expect(await fs.readFile(path.join(root, manifest), "utf8")).toBe(
      "{broken project",
    );
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    expect(await fs.readFile(path.join(root, manifest), "utf8")).toBe(
      "{broken project",
    );
    await open(page, root);
    await dialog
      .getByRole("button", { name: "Restore backup", exact: true })
      .click();
    await expect(
      page.getByRole("dialog", { name: "Recover unsaved work", exact: true }),
    ).toBeVisible();
    expect((await store.read()).revision).toBe(0);
    expect(
      (await fs.readdir(root)).filter((name) => name.includes(".corrupt-"))
        .length,
    ).toBe(1);
    expect((await store.readBackup()).revision).toBe(0);
    await page
      .getByRole("button", { name: "Restore unsaved work", exact: true })
      .click();
    await expect(page.locator("header strong")).toHaveText("Recovered edits");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator("header [role=status]")).toHaveText("Saved");
    expect((await store.read()).revision).toBe(2);
    expect(errors).toEqual([]);
  } finally {
    await page.goto("about:blank");
    await fs.rm(root, { recursive: true, force: true });
  }
});
test("project exports H.264 MP4 directly, defaults to AV1 and validates format loading failures", async ({
  page,
  request,
}) => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "video-project-mp4-ui-"),
  );
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    await fs.mkdir(path.join(root, "media"));
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=red:s=64x64",
      "-frames:v",
      "1",
      path.join(root, "media/still.png"),
    ]);
    const p = createProject("MP4 project", 64, 64);
    p.assets.push({
      id: "image",
      name: "Image",
      path: "media/still.png",
      kind: "image",
      duration: 0,
      width: 64,
      height: 64,
      audio: false,
    });
    const clip = newClip(p.assets[0]);
    clip.imageDuration = TICKS;
    p.tracks[0].push(clip);
    await new Store(root).save(p);
    await page.goto("/");
    await open(page, root);
    await page.route("**/api/export-formats**", (route) =>
      route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: "temporary unavailable" }),
      }),
    );
    await page.getByRole("button", { name: "Export", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Retry loading formats", exact: true }),
    ).toBeVisible();
    await expect(page.locator("#export-start")).toBeDisabled();
    await page.unroute("**/api/export-formats**");
    await page
      .getByRole("button", { name: "Retry loading formats", exact: true })
      .click();
    const formats = page.getByRole("combobox", {
      name: "Export file type",
      exact: true,
    });
    await expect(formats).toHaveValue("av1-webm");
    await formats.selectOption("h264-mp4");
    await expect(page.locator("#output")).toHaveValue("My video.mp4");
    await page.locator("#output").fill("finished.mp4");
    await page
      .getByRole("button", {
        name: "Choose output folder and export",
        exact: true,
      })
      .click();
    await folder(page, root);
    await expect(page.locator("#export-status")).toContainText("Exported to", {
      timeout: 20000,
    });
    const metadata = JSON.parse(
      execFileSync(
        "ffprobe",
        [
          "-v",
          "error",
          "-show_streams",
          "-of",
          "json",
          path.join(root, "finished.mp4"),
        ],
        { encoding: "utf8" },
      ),
    );
    expect(
      metadata.streams.find((s: any) => s.codec_type === "video").codec_name,
    ).toBe("h264");
    expect(
      metadata.streams.find((s: any) => s.codec_type === "audio").codec_name,
    ).toBe("aac");
    await page
      .getByRole("button", { name: "Cut and edit", exact: true })
      .click();
    await page.getByRole("button", { name: "Export", exact: true }).click();
    await expect(formats).toHaveValue("h264-mp4");
    await expect(page.locator("#output")).toHaveValue("finished.mp4");
    const token = (await page
      .locator('meta[name="app-token"]')
      .getAttribute("content"))!;
    for (const data of [
      { format: "unknown", name: "bad.mp4" },
      { format: "h264-mp4", name: "bad.webm" },
    ])
      expect(
        (
          await request.post(`/api/export?project=${p.id}`, {
            headers: { "x-app-token": token },
            data: { project: p, folder: root, quality: "balanced", ...data },
          })
        ).ok(),
      ).toBe(false);
    expect(errors).toEqual([]);
  } finally {
    await page.goto("about:blank");
    await fs.rm(root, { recursive: true, force: true });
  }
});
test("missing AV1 encoder requires an explicit alternative export selection", async ({
  page,
}) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "video-export-choice-"));
  try {
    await new Store(root).save(createProject("Choice", 64, 64));
    await page.goto("/");
    await open(page, root);
    await page.route("**/api/export-formats**", (route) =>
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify([
          { id: "h264-mp4", label: "H.264 · MP4", ext: "mp4" },
        ]),
      }),
    );
    await page.getByRole("button", { name: "Export", exact: true }).click();
    const formats = page.getByRole("combobox", {
      name: "Export file type",
      exact: true,
    });
    await expect(formats).toHaveValue("");
    await expect(page.locator("#export-start")).toBeDisabled();
    await formats.selectOption("h264-mp4");
    await expect(page.locator("#export-start")).toBeEnabled();
  } finally {
    await page.goto("about:blank");
    await fs.rm(root, { recursive: true, force: true });
  }
});
